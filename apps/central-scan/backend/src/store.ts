//
// The durable datastore for CVRs and configuration info.
//

import { Client as DbClient } from '@votingworks/db';
import {
  HmpbBallotPaperSize,
  type BatchInfo,
  type Iso8601Timestamp,
  mapSheet,
  type PageInterpretation,
  PageInterpretationSchema,
  type PageInterpretationWithFiles,
  safeParseJson,
  type SheetOf,
  type Side,
  type SystemSettings,
  type AdjudicationReason,
  type DiagnosticRecord,
  type DiagnosticType,
  type ElectionKey,
} from '@votingworks/types';
import {
  assert,
  assertDefined,
  find,
  type Optional,
} from '@votingworks/basics';
import { DateTime } from 'luxon';
import { dirname, join } from 'node:path';
import { randomUUID as uuid } from 'node:crypto';
import {
  type AcceptedSheet,
  type BallotPositionsStore,
  type CandidateOrderingsStore,
  type ElectionRecord,
  ElectionPackageStore,
  type RejectedSheet,
  type Sheet,
  addDiagnosticRecord,
  getMostRecentDiagnosticRecord,
  type ElectionPackageInclude,
} from '@votingworks/backend';
import {
  clearCastVoteRecordHashes,
  getCastVoteRecordRootHash,
  updateCastVoteRecordHashes,
} from '@votingworks/auth';
import type { BaseLogger } from '@votingworks/logging';
import { normalizeAndJoin } from './util/path.ts';
import type {
  DiscardedBatchesSummary,
  NetworkConnectionInfo,
} from './types.ts';

const SchemaPath = join(import.meta.dirname, '../schema.sql');

/** The parts of an election package this app imports. */
export const ELECTION_PACKAGE_INCLUDE = {
  uiStrings: false,
  ballots: false,
  ballotPositions: true,
  candidateOrderings: true,
} as const satisfies ElectionPackageInclude;

const getSheetsBaseQuery = `
  select
    sheets.id as id,
    batches.id as batchId,
    sheets.ballot_audit_id as ballotAuditId,
    front_interpretation_json as frontInterpretationJson,
    back_interpretation_json as backInterpretationJson,
    front_image_path as frontImagePath,
    back_image_path as backImagePath,
    sheets.deleted_at as deletedAt,
    row_number() over (partition by batches.id order by sheets.created_at) indexInBatch
  from sheets left join batches on
    sheets.batch_id = batches.id
`;

interface SheetRow {
  id: string;
  batchId: string;
  ballotAuditId: string;
  frontInterpretationJson: string;
  backInterpretationJson: string;
  frontImagePath: string;
  backImagePath: string;
  deletedAt: Iso8601Timestamp | null;
  indexInBatch: number;
}

function sheetRowToAcceptedSheet(row: SheetRow): AcceptedSheet {
  assert(row.deletedAt === null);
  return {
    type: 'accepted',
    id: row.id,
    batchId: row.batchId,
    ballotAuditId: row.ballotAuditId || undefined,
    interpretation: mapSheet(
      [row.frontInterpretationJson, row.backInterpretationJson],
      (json) => safeParseJson(json, PageInterpretationSchema).unsafeUnwrap()
    ),
    frontImagePath: row.frontImagePath,
    backImagePath: row.backImagePath,
    indexInBatch: row.indexInBatch,
  };
}

function sheetRowToRejectedSheet(row: SheetRow): RejectedSheet {
  assert(row.deletedAt !== null);
  return {
    type: 'rejected',
    id: row.id,
    frontImagePath: row.frontImagePath,
    backImagePath: row.backImagePath,
    ballotAuditId: row.ballotAuditId,
  };
}

function sheetRowToSheet(row: SheetRow): Sheet {
  return row.deletedAt === null
    ? sheetRowToAcceptedSheet(row)
    : sheetRowToRejectedSheet(row);
}

/**
 * Manages a data store for imported ballot image batches and cast vote records
 * interpreted by reading the sheets.
 */
export class Store {
  private readonly client: DbClient;
  private readonly electionPackageStore: ElectionPackageStore<
    typeof ELECTION_PACKAGE_INCLUDE
  >;

  private constructor(
    client: DbClient,
    electionPackageStore: ElectionPackageStore<typeof ELECTION_PACKAGE_INCLUDE>
  ) {
    this.client = client;
    this.electionPackageStore = electionPackageStore;
  }

  // Used by shared CVR export logic in libs/backend
  // oxlint-disable-next-line vx/gts-no-public-class-fields
  readonly scannerType = 'central';

  /**
   * Ephemeral connection status maintained by the scanner networking loop.
   * Kept in memory (not the database) since it's runtime state that should
   * reset with the process.
   */
  private networkConnectionInfo: NetworkConnectionInfo = { status: 'offline' };

  /**
   * The batch whose cast vote records the sync loop is currently sending to a
   * VxAdmin host (see `BatchInfo.isSendingToAdmin`). In memory only, like the
   * loop's retry state.
   */
  private sendingToAdminBatchId?: string;

  getNetworkConnectionInfo(): NetworkConnectionInfo {
    return this.networkConnectionInfo;
  }

  setNetworkConnectionInfo(connectionInfo: NetworkConnectionInfo): void {
    this.networkConnectionInfo = connectionInfo;
  }

  getDbPath(): string {
    return this.client.getDatabasePath();
  }

  /**
   * Builds and returns a new store whose data is kept in memory.
   */
  static memoryStore(): Store {
    return new Store(
      DbClient.memoryClient(SchemaPath),
      ElectionPackageStore.memoryStore(ELECTION_PACKAGE_INCLUDE)
    );
  }

  /**
   * Builds and returns a new store whose session is at `sessionDbPath` and
   * whose election package is at `electionPackageDbPath`.
   */
  static fileStore(
    sessionDbPath: string,
    electionPackageDbPath: string,
    logger: BaseLogger
  ): Store {
    return new Store(
      DbClient.fileClient(sessionDbPath, logger, SchemaPath),
      ElectionPackageStore.fileStore(
        electionPackageDbPath,
        ELECTION_PACKAGE_INCLUDE,
        logger
      )
    );
  }

  /**
   * Writes a copy of the database to the given path.
   */
  // @coverage-defer
  backup(filepath: string): void {
    this.client.run('vacuum into ?', filepath);
  }

  /**
   * Resets the database and any cached data in the store.
   */
  reset(): void {
    this.sendingToAdminBatchId = undefined;
    this.client.reset();
    this.electionPackageStore.reset();
  }

  close(): void {
    this.client.close();
    this.electionPackageStore.close();
  }

  /**
   * Runs the given function in a transaction. If the function throws an error,
   * the transaction is rolled back. Otherwise, the transaction is committed.
   *
   * Returns the result of {@link fn}.
   */
  withTransaction<T>(fn: () => T): T {
    return this.client.transaction(() => fn());
  }

  getElectionPackageStore(): ElectionPackageStore<
    typeof ELECTION_PACKAGE_INCLUDE
  > {
    return this.electionPackageStore;
  }

  getBallotPositionsStore(): BallotPositionsStore {
    return this.electionPackageStore.getBallotPositionsStore();
  }

  getCandidateOrderingsStore(): CandidateOrderingsStore {
    return this.electionPackageStore.getCandidateOrderingsStore();
  }

  /**
   * Gets whether an election is currently configured.
   */
  hasElection(): boolean {
    return Boolean(this.client.one('select id from election'));
  }

  /**
   * Starts the session for the imported election package, which is what makes
   * the machine configured, so it comes after the package is imported.
   */
  startElectionSession(): void {
    this.client.run('delete from election');
    this.client.run('insert into election (id) values (1)');
  }

  /**
   * Gets the current election definition and election package hash.
   */
  getElectionRecord(): ElectionRecord | undefined {
    return this.hasElection()
      ? this.electionPackageStore.getElectionRecord()
      : undefined;
  }

  /**
   * Retrieves the election key (used for auth) for the current election.
   */
  getElectionKey(): ElectionKey | undefined {
    return this.hasElection()
      ? this.electionPackageStore.getElectionKey()
      : undefined;
  }

  /**
   * Gets the current jurisdiction.
   */
  getJurisdiction(): string | undefined {
    return this.electionPackageStore.getJurisdiction();
  }

  /**
   * Gets the polling place where ballots are being centrally scanned, if one
   * has been selected.
   */
  getPollingPlaceId(): Optional<string> {
    const row = this.client.one('select polling_place_id from election') as
      | { polling_place_id: string | null }
      | undefined;

    return row?.polling_place_id || undefined;
  }

  /**
   * Sets the polling place where ballots are being centrally scanned.
   */
  setPollingPlaceId(id: string | null): void {
    assert(this.hasElection(), 'Cannot set polling place without an election.');
    this.client.run('update election set polling_place_id = ?', id);
  }

  /**
   * Gets system settings or undefined if they aren't loaded yet
   */
  getSystemSettings(): SystemSettings | undefined {
    return this.electionPackageStore.getSystemSettings();
  }

  /**
   * Gets the current test mode setting value.
   */
  getTestMode(): boolean {
    const electionRow = this.client.one(
      'select is_test_mode as isTestMode from election'
    ) as { isTestMode: number } | undefined;

    if (!electionRow) {
      return true;
    }

    return Boolean(electionRow.isTestMode);
  }

  /**
   * Sets the current test mode setting value.
   */
  setTestMode(testMode: boolean): void {
    if (!this.hasElection()) {
      throw new Error('Cannot set test mode without an election.');
    }

    this.client.run('update election set is_test_mode = ?', testMode ? 1 : 0);
  }

  getIsImprintingEnabled(): boolean {
    const electionRow = this.client.one(
      'select is_imprinting_enabled as isImprintingEnabled from election'
    ) as { isImprintingEnabled: number } | undefined;

    if (!electionRow) {
      return true;
    }

    return Boolean(electionRow.isImprintingEnabled);
  }

  setIsImprintingEnabled(isImprintingEnabled: boolean): void {
    assert(
      this.hasElection(),
      'Cannot set imprinting status without an election.'
    );

    this.client.run(
      'update election set is_imprinting_enabled = ?',
      isImprintingEnabled ? 1 : 0
    );
  }

  getIsDoubleFeedEjectionEnabled(): boolean {
    const electionRow = this.client.one(
      'select is_double_feed_ejection_enabled as isEnabled from election'
    ) as { isEnabled: number } | undefined;
    return electionRow ? Boolean(electionRow.isEnabled) : true;
  }

  setIsDoubleFeedEjectionEnabled(isEnabled: boolean): void {
    assert(
      this.hasElection(),
      'Cannot set double feed ejection without an election.'
    );
    this.client.run(
      'update election set is_double_feed_ejection_enabled = ?',
      isEnabled ? 1 : 0
    );
  }

  /** Counts a double-fed sheet the scanner sent to its rear output tray during the batch. */
  recordEjectedDoubleFeed(batchId: string): void {
    this.client.run(
      'update batches set ejected_double_feed_count = ejected_double_feed_count + 1 where id = ?',
      batchId
    );
  }

  getBallotPaperSizeForElection(): HmpbBallotPaperSize {
    const electionRecord = this.getElectionRecord();
    return (
      electionRecord?.electionDefinition.election.ballotLayout.paperSize ??
      // @coverage-defer
      HmpbBallotPaperSize.Letter
    );
  }

  getAdjudicationReasons(): readonly AdjudicationReason[] {
    return assertDefined(this.getSystemSettings())
      .centralScanAdjudicationReasons;
  }

  /**
   * Adds a batch and returns its id.
   */
  addBatch(): string {
    const id = uuid();
    const pollingPlaceId = this.getPollingPlaceId();
    assert(!!pollingPlaceId, 'polling place required for batch creation');

    this.client.run(
      `insert into batches (batch_number, id, polling_place_id)
        values (
          (select coalesce(max(batch_number), 0) + 1 from batches),
          ?,
          ?
        )`,
      id,
      pollingPlaceId
    );
    this.client.run(
      `update batches set label = 'Batch ' || batch_number WHERE id = ?`,
      id
    );
    return id;
  }

  /**
   * Marks the batch with id `batchId` as finished.
   */
  finishBatch(batchId: string): void {
    this.client.run(
      'update batches set ended_at = current_timestamp where id = ?',
      batchId
    );
  }

  /**
   * Returns the current CVR revision, which advances whenever a sheet is added
   * or a sheet or batch is deleted.
   */
  getCvrRevision(): number {
    const row = this.client.one(
      'select cvr_revision as cvrRevision from election'
    ) as { cvrRevision: number } | undefined;
    return assertDefined(row).cvrRevision;
  }

  private nextCvrRevision(): number {
    this.client.run('update election set cvr_revision = cvr_revision + 1');
    return this.getCvrRevision();
  }

  /**
   * Records that the CVRs as of `cvrRevision` (from {@link getCvrRevision})
   * have been backed up.
   */
  setScannerBackedUp(cvrRevision = this.getCvrRevision()): void {
    // @coverage-defer
    if (!this.hasElection()) {
      throw new Error('Unconfigured scanner cannot be backed up.');
    }

    this.client.run(
      'update election set scanner_backed_up_cvr_revision = ?',
      cvrRevision
    );
  }

  /**
   * Returns the CVR revision of the last scanner backup, if any.
   */
  getScannerBackedUpCvrRevision(): number | undefined {
    const row = this.client.one(
      'select scanner_backed_up_cvr_revision as revision from election'
    ) as { revision: number | null } | undefined;
    return row?.revision ?? undefined;
  }

  getBallotsCounted(): number {
    const row = this.client.one(`
      select
        count(*) as ballotsCounted
      from
        sheets inner join batches
      on
        sheets.batch_id = batches.id
      and
        sheets.deleted_at is null
      where
        batches.deleted_at is null
    `) as { ballotsCounted: number };

    return row.ballotsCounted;
  }

  /**
   * Returns whether the appropriate backups have been completed and it is safe
   * to unconfigure a machine / reset the election session. Always returns
   * true in test mode.
   */
  getCanUnconfigure(): boolean {
    // Always allow in test mode
    if (this.getTestMode()) {
      return true;
    }

    // Allow if no ballots have been counted
    if (!this.getBallotsCounted()) {
      return true;
    }

    const backedUpCvrRevision = this.getScannerBackedUpCvrRevision();

    // Require that a scanner backup has taken place
    if (backedUpCvrRevision === undefined) {
      return false;
    }

    // Adding or deleting sheets would have updated the CVR count
    const { maxSheetsCreatedRevision, maxSheetsDeletedRevision } = this.client
      .one(`
        select
          (select max(created_cvr_revision) from sheets)
            as maxSheetsCreatedRevision,
          (select max(deleted_cvr_revision) from sheets)
            as maxSheetsDeletedRevision
      `) as {
      maxSheetsCreatedRevision: number;
      maxSheetsDeletedRevision: number | null;
    };

    // Deleting non-empty batches would have updated the CVR count
    const { maxBatchesDeletedRevision } = this.client.one(`
      select
        max(batches.deleted_cvr_revision) as maxBatchesDeletedRevision
      from batches inner join sheets
      on sheets.batch_id = batches.id
      where sheets.deleted_at is null
    `) as {
      maxBatchesDeletedRevision: number | null;
    };

    return (
      backedUpCvrRevision >=
      Math.max(
        maxBatchesDeletedRevision ?? 0,
        maxSheetsCreatedRevision,
        maxSheetsDeletedRevision ?? 0
      )
    );
  }

  /**
   * Adds a sheet to an existing batch.
   */
  addSheet(
    sheetId: string,
    batchId: string,
    [front, back]: SheetOf<PageInterpretationWithFiles>,
    ballotAuditId?: string
  ): void {
    this.client.run(
      `insert into sheets (
          id,
          batch_id,
          ballot_audit_id,
          front_image_path,
          front_interpretation_json,
          back_image_path,
          back_interpretation_json,
          created_cvr_revision
        ) values (
          ?, ?, ?, ?, ?, ?, ?, ?
        )`,
      sheetId,
      batchId,
      ballotAuditId || null,
      front.imagePath,
      JSON.stringify(front.interpretation),
      back.imagePath,
      JSON.stringify(back.interpretation),
      this.nextCvrRevision()
    );
  }

  /**
   * Mark a sheet as deleted
   */
  deleteSheet(sheetId: string): void {
    this.client.run(
      'update sheets set deleted_at = current_timestamp, deleted_cvr_revision = ? where id = ?',
      this.nextCvrRevision(),
      sheetId
    );
  }

  resetElectionSession(): void {
    // @coverage-defer
    if (this.hasElection()) {
      this.client.transaction(() => {
        // Delete batches, which will cascade delete sheets
        this.client.run('delete from batches');
        this.client.run(
          'update election set cvr_revision = 0, scanner_backed_up_cvr_revision = null'
        );
      });
      this.sendingToAdminBatchId = undefined;
    }
  }

  getBallotImagePath(sheetId: string, side: Side): Optional<string> {
    const row = this.client.one(
      `
      select
        ${side}_image_path as imagePath
      from
        sheets
      where
        id = ?
    `,
      sheetId
    ) as Optional<{ imagePath: string }>;

    // @coverage-defer
    if (!row) {
      return;
    }

    return normalizeAndJoin(dirname(this.getDbPath()), row.imagePath);
  }

  getBallotAuditId(sheetId: string): string | undefined {
    const row = this.client.one(
      'select ballot_audit_id as ballotAuditId from sheets where id = ?',
      sheetId
    ) as { ballotAuditId: string | null } | undefined;
    return row?.ballotAuditId ?? undefined;
  }

  getSheetInterpretation(sheetId: string): SheetOf<PageInterpretation> {
    const row = assertDefined(
      this.client.one(
        `
        select
          front_interpretation_json as frontInterpretationJson,
          back_interpretation_json as backInterpretationJson
        from sheets
        where id = ?
        `,
        sheetId
      )
    ) as {
      frontInterpretationJson: string;
      backInterpretationJson: string;
    };

    return [
      JSON.parse(row.frontInterpretationJson),
      JSON.parse(row.backInterpretationJson),
    ];
  }

  /**
   * Discard an in-progress batch, hard-deleting it from the db.
   */
  discardBatch(batchId: string): void {
    const deleted = this.client.one(
      'delete from batches where id = ? and ended_at is null returning id',
      batchId
    );
    assert(deleted, `cannot discard finished batch ${batchId}`);
  }

  /**
   * Mark a batch as deleted
   */
  deleteBatch(batchId: string): boolean {
    const { count } = this.client.one(
      'select count(*) as count from batches where deleted_at is null and id = ?',
      batchId
    ) as { count: number };

    this.client.run(
      'update batches set deleted_at = current_timestamp, deleted_cvr_revision = ? where id = ?',
      this.nextCvrRevision(),
      batchId
    );
    return count > 0;
  }

  /** Deletes unfinished batches and their sheets, returning what was discarded. */
  cleanupIncompleteBatches(): DiscardedBatchesSummary {
    const summary = this.client.one(`
      select
        count(distinct batches.id) as batchCount,
        count(sheets.id) as sheetCount
      from
        batches left join sheets
      on
        sheets.batch_id = batches.id
      and
        sheets.deleted_at is null
      where
        batches.ended_at is null
      and
        batches.deleted_at is null
    `) as DiscardedBatchesSummary;
    // cascades to the sheets
    this.client.run('delete from batches where ended_at is null');
    return summary;
  }

  /**
   * Lists the IDs of all batches
   */
  getAllBatchIds(): string[] {
    const rows = this.client.all('select id from batches') as Array<{
      id: string;
    }>;
    return rows.map(({ id }) => id);
  }

  /**
   * Gets all batches, including their sheet count.
   */
  getBatches(): BatchInfo[] {
    interface SqliteBatchInfo {
      id: string;
      batchNumber: number;
      label: string;
      pollingPlaceId: string;
      startedAt: string;
      endedAt: string | null;
      count: number;
      sentToAdminAt: string | null;
      sendToAdminError: string | null;
      removedFromAdminAt: string | null;
      ejectedDoubleFeedCount: number;
    }
    const batchInfo = this.client.all(`
      select
        batches.id as id,
        batches.batch_number as batchNumber,
        batches.label as label,
        batches.polling_place_id as pollingPlaceId,
        strftime('%s', started_at) as startedAt,
        (case when ended_at is null then ended_at else strftime('%s', ended_at) end) as endedAt,
        (case when sent_to_admin_at is null then sent_to_admin_at else strftime('%s', sent_to_admin_at) end) as sentToAdminAt,
        send_to_admin_error as sendToAdminError,
        (case when removed_from_admin_at is null then removed_from_admin_at else strftime('%s', removed_from_admin_at) end) as removedFromAdminAt,
        batches.ejected_double_feed_count as ejectedDoubleFeedCount,
        count(sheets.batch_id) as count
      from
        batches left join sheets
      on
        sheets.batch_id = batches.id
      and
        sheets.deleted_at is null
      where
        batches.deleted_at is null
      group by
        batches.id,
        batches.started_at,
        batches.ended_at
      order by
        batches.started_at desc
    `) as SqliteBatchInfo[];
    return batchInfo.map((info) => ({
      id: info.id,
      batchNumber: info.batchNumber,
      label: info.label,
      pollingPlaceId: info.pollingPlaceId,
      // oxlint-disable-next-line vx/gts-safe-number-parse
      startedAt: DateTime.fromSeconds(Number(info.startedAt)).toISO(),
      endedAt:
        // oxlint-disable-next-line vx/gts-safe-number-parse
        (info.endedAt && DateTime.fromSeconds(Number(info.endedAt)).toISO()) ||
        undefined,
      count: info.count,
      sentToAdminAt:
        (info.sentToAdminAt &&
          // oxlint-disable-next-line vx/gts-safe-number-parse
          DateTime.fromSeconds(Number(info.sentToAdminAt)).toISO()) ||
        undefined,
      sendToAdminError: info.sendToAdminError || undefined,
      isSendingToAdmin: info.id === this.sendingToAdminBatchId || undefined,
      removedFromAdminAt:
        (info.removedFromAdminAt &&
          // oxlint-disable-next-line vx/gts-safe-number-parse
          DateTime.fromSeconds(Number(info.removedFromAdminAt)).toISO()) ||
        undefined,
      ejectedDoubleFeedCount: info.ejectedDoubleFeedCount || undefined,
    }));
  }

  /**
   * The oldest completed batch whose cast vote records have not yet been sent
   * to a VxAdmin host. A batch marked failed is excluded until an operator
   * retries it.
   */
  getNextBatchToSendToAdmin(): Optional<BatchInfo> {
    const row = this.client.one(`
      select id
      from batches
      where
        ended_at is not null
        and deleted_at is null
        and sent_to_admin_at is null
        and send_to_admin_error is null
      order by started_at asc, batch_number asc
      limit 1
    `) as Optional<{ id: string }>;
    return row && this.getBatch(row.id);
  }

  /** Records which batch, if any, is being sent to a VxAdmin host. */
  setSendingToAdminBatchId(batchId?: string): void {
    this.sendingToAdminBatchId = batchId;
  }

  /**
   * Records that a batch's cast vote records were successfully sent to a
   * VxAdmin host.
   */
  setBatchSentToAdmin(batchId: string): void {
    this.client.run(
      'update batches set sent_to_admin_at = current_timestamp, send_to_admin_error = null where id = ?',
      batchId
    );
  }

  /**
   * Clears a batch's sent-to-VxAdmin state so the sync loop sends it again,
   * e.g. after its import was removed on the host.
   */
  setBatchUnsentToAdmin(batchId: string): void {
    this.client.run(
      `
        update batches
        set sent_to_admin_at = null, send_to_admin_error = null, removed_from_admin_at = null
        where id = ?
      `,
      batchId
    );
  }

  /**
   * Marks as removed from the host any sent batch missing from the batches the
   * VxAdmin host reported holding in a heartbeat sent at `requestedAt` (epoch
   * milliseconds), and returns the newly marked batches. A batch sent after
   * the heartbeat was requested doesn't count as missing, since the host may
   * have committed it only after answering. `sent_to_admin_at` has one-second
   * resolution, so the times are compared in whole seconds.
   */
  markBatchesRemovedFromAdmin(
    hostBatchIds: string[],
    requestedAt: number
  ): Array<{ id: string; label: string }> {
    return this.client.all(
      `
        update batches
        set removed_from_admin_at = current_timestamp
        where
          deleted_at is null
          and sent_to_admin_at is not null
          and removed_from_admin_at is null
          and cast(strftime('%s', sent_to_admin_at) as integer) < ?
          and id not in (select value from json_each(?))
        returning id, label
      `,
      Math.floor(requestedAt / 1000),
      JSON.stringify(hostBatchIds)
    ) as Array<{ id: string; label: string }>;
  }

  /**
   * Sets or clears a batch's send-to-VxAdmin failure state. While set, the
   * batch is skipped by the sync loop (other batches keep sending) until an
   * operator retries it. Either way the batch's send attempts start over.
   */
  setBatchSendToAdminError(batchId: string, error: string | null): void {
    this.client.run(
      'update batches set send_to_admin_error = ? where id = ?',
      error,
      batchId
    );
  }

  /**
   * Gets a batch by ID, expecting it to exist.
   */
  getBatch(batchId: string): BatchInfo {
    return find(this.getBatches(), (b) => b.id === batchId);
  }

  /**
   * Yields all scanned sheets that were accepted and should be tabulated
   */
  *forEachAcceptedSheet(): Generator<AcceptedSheet> {
    const sql = `${getSheetsBaseQuery}
      where
        batches.deleted_at is null and
        sheets.deleted_at is null
      order by sheets.created_at
    `;
    for (const row of this.client.each(sql) as Iterable<SheetRow>) {
      yield sheetRowToAcceptedSheet(row);
    }
  }

  /**
   * Yields all scanned sheets
   */
  *forEachSheet(): Generator<Sheet> {
    const sql = `${getSheetsBaseQuery}
      where
        batches.deleted_at is null
      order by sheets.created_at
    `;
    for (const row of this.client.each(sql) as Iterable<SheetRow>) {
      yield sheetRowToSheet(row);
    }
  }

  getCastVoteRecordRootHash(): string {
    return getCastVoteRecordRootHash(this.client);
  }

  updateCastVoteRecordHashes(cvrId: string, cvrHash: string): void {
    updateCastVoteRecordHashes(this.client, cvrId, cvrHash);
  }

  clearCastVoteRecordHashes(): void {
    clearCastVoteRecordHashes(this.client);
  }

  addDiagnosticRecord(record: Omit<DiagnosticRecord, 'timestamp'>): void {
    addDiagnosticRecord(this.client, record);
  }

  getMostRecentDiagnosticRecord(
    type: DiagnosticType
  ): DiagnosticRecord | undefined {
    return getMostRecentDiagnosticRecord(this.client, type);
  }
}
