//
// The durable datastore for election data, CVRs, and adjudication info.
//

import {
  type Optional,
  type Result,
  err,
  ok,
  typedAs,
  isResult,
  assert,
  DateWithoutTime,
  assertDefined,
  unique,
  deepEqual,
  throwIllegalValue,
} from '@votingworks/basics';
import {
  type BackupError,
  type Bindable,
  Client as DbClient,
  type Statement,
} from '@votingworks/db';
import {
  AdjudicationReason,
  type Contest,
  type BallotId,
  type BallotPageLayout,
  BallotPageLayoutSchema,
  type ContestId,
  type ContestOptionId,
  type DiagnosticRecord,
  type DistrictId,
  type Election,
  type ElectionDefinition,
  type Id,
  type Iso8601Timestamp,
  type Precinct,
  type PrecinctId,
  safeParse,
  parseValidatedElection,
  safeParseJson,
  type Side,
  type SystemSettings,
  safeParseSystemSettings,
  Tabulation,
  Admin,
  type BallotType,
  type DiagnosticType,
  type ElectionKey,
  type BallotStyleGroupId,
  type BallotStyleGroup,
  getContests,
  type SheetOf,
  type ElectionId,
  type ElectionRegisteredVoterCountsByParty,
  ElectionRegisteredVoterCountsByPartySchema,
  fromTotalRegisteredVoterCounts,
  isPrecinctCount,
  isSplitCounts,
  type UserRole,
  isCombinedBallotPrimary,
  getPrimaryElectionType,
  type PartyId,
  type BallotCandidateOrderings,
  type CandidateOrderings,
  unsafeParseJson,
  CandidateOrderingsSchema,
  validateCandidateOrderings,
  ElectionPackageFileName,
  BallotCandidateOrderingsSchema,
  BallotPositionsSchema,
  type PrimaryElectionType,
} from '@votingworks/types';
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import {
  buildRegisteredVoterCount,
  groupPartyRegisteredVoterCounts,
  type PartyRegisteredVoterCountRow,
  type PrecinctRegisteredVoterCounts,
  toPartyRegisteredVoterCountRows,
} from '@votingworks/election-definition-backend';
import { dirname, join, sep } from 'node:path';
import type { Buffer } from 'node:buffer';
import { randomUUID as uuid } from 'node:crypto';
import {
  asSqliteBool,
  fromSqliteBool,
  generateElectionBasedSubfolderName,
  getBallotStyleGroup,
  getGroupedBallotStyles,
  getOfficialCandidateNameLookup,
  inferPartyFromVotes,
  partisanContests,
  uniqueContestOptions,
  type SqliteBool,
} from '@votingworks/utils';
import {
  addDiagnosticRecord,
  getMostRecentDiagnosticRecord,
  readElectionPackageFromFile,
  safeStreamElectionPackageJsonlEntry,
  withElectionPackageZip,
  type ElectionPackageError,
  type ElectionPackageZip,
  type ParsedElectionPackage,
} from '@votingworks/backend';
import type { BaseLogger } from '@votingworks/logging';
import {
  type CastVoteRecordFileRecord,
  CastVoteRecordFileRecordSchema,
  type CvrFileMode,
  type ElectionRecord,
  type ManualResultsIdentifier,
  type ManualResultsMetadataRecord,
  type ManualResultsRecord,
  type ScannerBatch,
  type QualifiedWriteInCandidateRecord,
  type WriteInCandidateRecord,
  type WriteInRecord,
  type WriteInRecordAdjudicatedInvalid,
  type WriteInRecordAdjudicatedOfficialCandidate,
  type WriteInRecordAdjudicatedWriteInCandidate,
  type WriteInRecordPending,
  type ManualResultsFilter,
  type CardTally,
  type CastVoteRecordVoteInfo,
  type WriteInAdjudicationActionOfficialCandidate,
  type WriteInAdjudicationActionInvalid,
  type WriteInAdjudicationActionWriteInCandidate,
  type CastVoteRecordAdjudicationFlags,
  type CvrTag,
  type WriteInForTally,
  type AppMode,
  type BaseStore,
  type MachineRecord,
  type NetworkedMachineRole,
  type RegistrationErrorType,
  type BallotAdjudicationQueueMetadata,
  type BallotAdjudicationData,
  type ContestAdjudicationData,
  type ContestOptionAdjudicationData,
  type AdjudicatedCvrContest,
  type AdjudicationError,
} from './types.ts';
import { ElectionDefinitionStore } from './election_definition/store.ts';
import { buildAdjudicatedContestOption } from './adjudication.ts';
import { deriveCvrContestTag } from './util/cast_vote_records.ts';
import { rootDebug } from './util/debug.ts';
import { getFilterPrecinctIds } from './util/filters.ts';
import { STALE_MACHINE_THRESHOLD_MS } from './globals.ts';
import type { ElectionMetadata } from './backup/backup_manifest.ts';

const debug = rootDebug.extend('store');

type StoreCastVoteRecordAttributes = Omit<
  Tabulation.CastVoteRecordAttributes,
  'partyId'
> & {
  readonly partyId: string | null;
};

interface DeleteCvrFileResult {
  filename: string;
  batchIds: string[];
}

/**
 * Path to the store's schema file, i.e. the file that defines the database.
 */
const SchemaPath = join(import.meta.dirname, '../schema.sql');

function convertSqliteTimestampToIso8601(
  sqliteTimestamp: string
): Iso8601Timestamp {
  return new Date(sqliteTimestamp).toISOString();
}

function asQueryPlaceholders(list: unknown[]): string {
  const questionMarks = list.map(() => '?');
  return `(${questionMarks.join(', ')})`;
}

function getTabulationPartyGroupId(p: {
  election: Election;
  // oxlint-disable-next-line vx/gts-use-optionals
  partyId: PartyId | null | undefined;
}): PartyId | Tabulation.NoPartyId | undefined {
  if (p.partyId) return p.partyId;

  return getPrimaryElectionType(p.election) === 'closed'
    ? Tabulation.NO_PARTY_ID
    : undefined;
}

function constructElectionPackageFilePath(
  electionPackagesPath: string,
  electionId: string
): string {
  assert(
    !electionId.includes(sep),
    `Election ID contains a path separator: ${electionId}`
  );
  return join(electionPackagesPath, `${electionId}.zip`);
}

/**
 * Restricts adjudication queue lookups to escalated or non-escalated ballots.
 */
export type EscalatedBallotFilter = 'only' | 'exclude';

function escalatedBallotConditionSql(
  escalatedBallotFilter: EscalatedBallotFilter | undefined,
  alias: string
): string {
  switch (escalatedBallotFilter) {
    case 'only':
      return `and ${alias}.is_escalated = 1`;
    case 'exclude':
      return `and ${alias}.is_escalated = 0`;
    case undefined:
      return '';
    default:
      return throwIllegalValue(escalatedBallotFilter);
  }
}

/**
 * The canonical sort-key expressions for the ballot adjudication queue, for
 * the given `cvrs` table alias.
 */
function adjudicationSortKeyExprs(alias: string): string[] {
  return [
    `case when ${alias}.is_blank = 1 then 1 else 0 end`,
    `case when ${alias}.card_type = 'bmd' then 1 else 0 end`,
    `coalesce(${alias}.ballot_style_group_id, '')`,
    `coalesce(${alias}.sheet_number, 0)`,
    `${alias}.id`,
  ];
}

/**
 * The SQL query parts corresponding to the given party ID filter, if any.
 */
function partyFilterSql(p: {
  primaryType: Exclude<PrimaryElectionType, 'combined'> | null;
  partyIds: Array<PartyId | Tabulation.NoPartyId>;
}): { clause: string; params: PartyId[] } {
  const realPartyIds = p.partyIds.filter(
    (id): id is PartyId => !Tabulation.isNoPartyId(id)
  );

  const includesNoPartyFilter = realPartyIds.length < p.partyIds.length;
  assert(
    !includesNoPartyFilter || p.primaryType === 'closed',
    '"No Party" filter is only supported for closed primaries'
  );

  const clause = [
    `ballot_styles.party_id in ${asQueryPlaceholders(realPartyIds)}`,
  ];
  if (includesNoPartyFilter) clause.push('ballot_styles.party_id is null');

  return {
    clause: `(${clause.join(' or ')})`,
    params: realPartyIds,
  };
}

/**
 * Manages a data store for imported election data, cast vote records, and
 * transcribed and adjudicated write-ins.
 */
export class Store implements BaseStore {
  private readonly client: DbClient;
  private readonly electionDefinitionStore: ElectionDefinitionStore;
  private readonly ballotImagesPath: string;
  private readonly electionPackagesPath: string;
  private cachedElection?: {
    id: Id;
    electionDefinition: ElectionDefinition;
  };

  private constructor(
    client: DbClient,
    ballotImagesPath: string,
    electionPackagesPath: string
  ) {
    this.client = client;
    this.electionDefinitionStore = new ElectionDefinitionStore(client);
    this.ballotImagesPath = ballotImagesPath;
    this.electionPackagesPath = electionPackagesPath;
  }

  get electionDefinition(): ElectionDefinitionStore {
    return this.electionDefinitionStore;
  }

  getDbPath(): string {
    return this.client.getDatabasePath();
  }

  getBallotImagesPath(): string {
    return this.ballotImagesPath;
  }

  getElectionPackagesPath(): string {
    return this.electionPackagesPath;
  }

  /** Where VxAdmin keeps the election definition's built election package. */
  getElectionDefinitionFilesPath(): string {
    return join(this.electionPackagesPath, 'election-definition');
  }

  /** Where VxAdmin keeps scratch files while building an election package. */
  getElectionDefinitionScratchPath(): string {
    return join(this.electionPackagesPath, 'election-definition-scratch');
  }

  /** Paths of the ballot files built for the election definition, if any. */
  getElectionDefinitionBallotFilePaths(): string[] {
    const electionInfo = this.electionDefinition.getElectionInfo();
    const electionPackage =
      electionInfo &&
      this.electionDefinition.getElectionPackage(electionInfo.electionId);
    if (electionPackage?.status !== 'succeeded') {
      return [];
    }
    const filesPath = this.getElectionDefinitionFilesPath();
    return [
      electionPackage.officialBallotsPath,
      electionPackage.sampleBallotsPath,
      electionPackage.testBallotsPath,
    ]
      .filter((ballotsPath) => ballotsPath !== undefined)
      .map((ballotsPath) => join(filesPath, ballotsPath));
  }

  /**
   * Builds and returns a new store whose data is kept in memory. A
   * `persistenceDirPath` must be provided, but may be a temporary directory if
   * desired.
   */
  static memoryStore(persistenceDirPath: string): Store {
    return new Store(
      DbClient.memoryClient(SchemaPath),
      join(persistenceDirPath, 'ballot-images'),
      join(persistenceDirPath, 'election-packages')
    );
  }

  /**
   * Builds and returns a new store with a database at `dbPath`, ballot images
   * stored in `ballotImagesPath`, and election packages stored in
   * `electionPackagesPath`.
   */
  static fileStore(
    dbPath: string,
    ballotImagesPath: string,
    electionPackagesPath: string,
    logger: BaseLogger
  ): Store {
    return new Store(
      DbClient.fileClient(dbPath, logger, SchemaPath),
      ballotImagesPath,
      electionPackagesPath
    );
  }

  /**
   * Writes a snapshot of this store's database to `path`, which must not
   * already name a file. Taken over this store's own connection, so writes
   * made through it while the snapshot runs are part of the snapshot rather
   * than a reason to start it over.
   *
   * See {@link Client.backup} for what a caller has to handle: a write already
   * in progress, and a snapshot stopped by `signal`.
   */
  backupTo(
    path: string,
    options?: { onProgress?: (fraction: number) => void; signal?: AbortSignal }
  ): Promise<Result<void, BackupError>> {
    return this.client.backup(path, options);
  }

  /**
   * Closes the underlying database connection. The store is unusable
   * afterwards.
   */
  close(): void {
    this.cachedElection = undefined;
    this.client.close();
  }

  /**
   * Closes the store, allowing it to be used with `using`.
   */
  [Symbol.dispose](): void {
    this.close();
  }

  /**
   * Resets the database, clearing any existing data.
   */
  async reset(): Promise<void> {
    const machineState = this.getMachineState();
    this.client.reset();
    this.setMachineState(machineState);
    await this.clearBallotImages();
    await this.clearElectionPackages();
  }

  isEarlyVotingEnabled(electionId: Id): boolean {
    return this.getSystemSettings(electionId).enableEarlyVoting ?? false;
  }

  /**
   * Derive the voting method from the ballot type and the
   * batch's ballot casting mode, if early voting is enabled.
   */
  private getVotingMethodSqlExpr(electionId: Id): string {
    if (this.isEarlyVotingEnabled(electionId)) {
      return `(CASE WHEN scanner_batches.ballot_casting_mode = 'early_voting' THEN 'early_voting' ELSE cvrs.ballot_type END)`;
    }
    return `cvrs.ballot_type`;
  }

  /**
   * SQL condition expression for withheld ballots - when countCentralScanBallotsOnlyAfterAdjudication
   * is enabled central scan unadjudicated ballots.
   * Requires cvrs joined to scanner_batches.
   */
  private getWithheldBallotsSqlCondition(electionId: Id): string {
    const { countCentralScanBallotsOnlyAfterAdjudication } =
      this.getSystemSettings(electionId);
    if (!countCentralScanBallotsOnlyAfterAdjudication) {
      // no ballots are withheld
      return 'false';
    }
    return `(
      scanner_batches.scanner_machine_type is 'central'
      and cvrs.is_adjudicated = 0
      and (${this.getAdjudicationQueueFilter(electionId, 'cvrs')})
    )`;
  }

  /**
   * SQL expression for a ballot's {@link Tabulation.ReportingStatus}.
   * Requires cvrs joined to scanner_batches.
   */
  private getReportingStatusSqlExpr(electionId: Id): string {
    return `case when ${this.getWithheldBallotsSqlCondition(
      electionId
    )} then 'notCounted' else 'counted' end`;
  }

  isInTransaction(): boolean {
    return this.client.isInTransaction();
  }

  /**
   * Runs the given function in a transaction. If the function throws an error,
   * the transaction is rolled back. Otherwise, the transaction is committed.
   *
   * If the function returns a `Result` type, the transaction will only be be
   * rolled back if the returned `Result` is an error.
   *
   * Returns the result of the function.
   */
  withTransaction<T>(fn: () => T): T {
    return this.client.transaction(fn, (result: T) => {
      if (isResult(result)) {
        return result.isOk();
      }

      return true;
    });
  }

  /**
   * Imports an election package from the given path and copies it to disk for
   * archiving and re-export.
   *
   * NOTE: Does not set the imported election as the current election. Callers
   * can follow up with a call to {@link setCurrentElectionId}.
   */
  async importElectionPackage(p: {
    candidateOrderingsBatchSize?: number;
    packagePath: string;
  }): Promise<
    Result<
      { electionId: Id; electionPackage: ParsedElectionPackage },
      ElectionPackageError
    >
  > {
    const id = uuid();

    const packageLocalPath = constructElectionPackageFilePath(
      this.electionPackagesPath,
      id
    );
    await mkdir(dirname(packageLocalPath), { recursive: true });

    let succeeded = false;
    try {
      await copyFile(p.packagePath, packageLocalPath);

      const packageResult = await readElectionPackageFromFile(packageLocalPath);
      if (packageResult.isErr()) return packageResult;

      const { electionPackage, electionPackageHash } = packageResult.ok();

      const r = await withElectionPackageZip(packageLocalPath, async (zip) => {
        const maxSheetsPerBallotResult = await this.calculateMaxSheetsPerBallot(
          zip,
          electionPackage.electionDefinition.election,
          electionPackage.systemSettings
        );
        if (maxSheetsPerBallotResult.isErr()) return maxSheetsPerBallotResult;

        this.withTransaction(() => {
          this.client.run(
            `
          insert into elections (
            id,
            election_data,
            ballot_hash,
            system_settings_data,
            max_sheets_per_ballot,
            election_package_hash
          ) values (?, ?, ?, ?, ?, ?)
          `,
            id,
            JSON.stringify(electionPackage.electionDefinition.election),
            electionPackage.electionDefinition.ballotHash,
            JSON.stringify(electionPackage.systemSettings),
            maxSheetsPerBallotResult.ok(),
            electionPackageHash
          );

          this.createElectionMetadataRecords({
            electionId: id,
            electionPackage,
          });
        });

        return this.importCandidateOrderings({
          batchSize: p.candidateOrderingsBatchSize,
          election: electionPackage.electionDefinition.election,
          electionId: id,
          settings: electionPackage.systemSettings,
          zip,
        });
      });
      if (r.isErr()) return r;

      succeeded = true;
      return ok({ electionId: id, electionPackage });
    } finally {
      if (!succeeded) {
        this.client.run(`delete from elections where id = ?`, id);
        this.cachedElection = undefined;

        // Be sure to clean up the election package file in case of failure.
        // The file may not exist if the copy itself failed (e.g. the source
        // was missing), so ignore missing-file errors rather than masking the
        // original error.
        await rm(packageLocalPath, { force: true });
      }
    }
  }

  /**
   * Gets all election records.
   */
  getElections(): ElectionRecord[] {
    return (
      this.client.all(`
      select
        id,
        ballot_hash as ballotHash,
        election_data as electionData,
        datetime(created_at, 'localtime') as createdAt,
        is_official_results as isOfficialResults,
        election_package_hash as electionPackageHash
      from elections
    `) as Array<{
        id: Id;
        ballotHash: string;
        electionData: string;
        createdAt: string;
        isOfficialResults: SqliteBool;
        electionPackageHash: string;
      }>
    ).map((r) => ({
      id: r.id,
      electionDefinition: {
        ballotHash: r.ballotHash,
        election: parseValidatedElection(r.electionData),
      },
      createdAt: convertSqliteTimestampToIso8601(r.createdAt),
      isOfficialResults: r.isOfficialResults === 1,
      electionPackageHash: r.electionPackageHash,
    }));
  }

  /**
   * Gets a specific election record.
   */
  getElection(electionId: string): ElectionRecord | undefined {
    const result = this.client.one(
      `
      select
        id,
        datetime(created_at, 'localtime') as createdAt,
        is_official_results as isOfficialResults,
        election_package_hash as electionPackageHash
      from elections
      where id = ?
    `,
      electionId
    ) as
      | {
          id: Id;
          createdAt: string;
          isOfficialResults: SqliteBool;
          electionPackageHash: string;
        }
      | undefined;
    if (!result) {
      return undefined;
    }
    return {
      id: result.id,
      electionDefinition: this.getElectionDefinition(result.id),
      createdAt: convertSqliteTimestampToIso8601(result.createdAt),
      isOfficialResults: result.isOfficialResults === 1,
      electionPackageHash: result.electionPackageHash,
    };
  }

  private getElectionDefinition(electionId: Id): ElectionDefinition {
    if (this.cachedElection?.id === electionId) {
      return this.cachedElection.electionDefinition;
    }
    const { ballotHash, electionData } = this.client.one(
      `
      select ballot_hash as ballotHash, election_data as electionData
      from elections
      where id = ?
      `,
      electionId
    ) as { ballotHash: string; electionData: string };
    const electionDefinition: ElectionDefinition = {
      ballotHash,
      election: parseValidatedElection(electionData),
    };
    this.cachedElection = { id: electionId, electionDefinition };
    return electionDefinition;
  }

  getElectionPackageHash(electionId: string): string | undefined {
    const result = this.client.one(
      `select election_package_hash as hash from elections where id = ?`,
      electionId
    ) as { hash: string } | undefined;

    return result?.hash;
  }

  /**
   * Fetches the identifying election data a backup's manifest records.
   */
  getElectionMetadata(electionId: Id): ElectionMetadata | undefined {
    const row = this.client.one(
      `
      select
        election_data ->> '$.id' as id,
        election_data ->> '$.title' as title,
        election_data ->> '$.date' as date,
        election_data ->> '$.jurisdiction.name' as jurisdictionName,
        election_data ->> '$.state' as state
      from elections
      where id = ?
      `,
      electionId
    ) as
      | {
          id: ElectionId;
          title: string;
          date: string;
          jurisdictionName: string;
          state: string;
        }
      | undefined;

    if (!row) {
      return undefined;
    }

    return {
      id: row.id,
      title: row.title,
      date: new DateWithoutTime(row.date),
      jurisdictionName: row.jurisdictionName,
      state: row.state,
    };
  }

  getMaxSheetsPerBallot(p: { electionId: string }): number {
    const row = this.client.one(
      `select max_sheets_per_ballot as max from elections where id = ?`,
      p.electionId
    ) as { max: number } | undefined;

    return assertDefined(row?.max, `election ${p.electionId} not found`);
  }

  /**
   * Builds the name of the directory that holds this election's exports, e.g.
   * backups. As with {@link getElectionMetadata}, this reads only the fields it
   * needs rather than the whole election definition.
   */
  getElectionBasedSubfolderName(electionId: Id): string | undefined {
    const row = this.client.one(
      `
      select
        election_data ->> '$.title' as title,
        election_data ->> '$.jurisdiction.name' as jurisdictionName,
        ballot_hash as ballotHash
      from elections
      where id = ?
      `,
      electionId
    ) as
      | {
          title: string;
          jurisdictionName: string;
          ballotHash: string;
        }
      | undefined;

    if (!row) {
      return undefined;
    }

    return generateElectionBasedSubfolderName(
      { title: row.title, jurisdiction: { name: row.jurisdictionName } },
      row.ballotHash
    );
  }

  getElectionPackageFilePath(electionId: string): string | undefined {
    const result = this.client.one(
      `
      select id
      from elections
      where id = ?
      `,
      electionId
    ) as { id: Id } | undefined;
    return result
      ? constructElectionPackageFilePath(this.electionPackagesPath, electionId)
      : undefined;
  }

  private setRegisteredVoterCounts(
    electionId: Id,
    counts: ElectionRegisteredVoterCountsByParty
  ): void {
    for (const [precinctId, entry] of Object.entries(counts)) {
      if (isPrecinctCount(entry)) {
        this.client.run(
          `
            insert into precinct_registered_voter_counts (election_id, precinct_id, count, has_party_breakdown)
            values (?, ?, ?, ?)
          `,
          electionId,
          precinctId,
          entry.total,
          entry.byParty === undefined ? 0 : 1
        );
        for (const row of toPartyRegisteredVoterCountRows(precinctId, entry)) {
          this.client.run(
            `
              insert into precinct_party_registered_voter_counts (election_id, precinct_id, party_id, count)
              values (?, ?, ?, ?)
            `,
            electionId,
            precinctId,
            row.partyId,
            row.count
          );
        }
      } else {
        for (const [splitId, count] of Object.entries(entry.splits)) {
          this.client.run(
            `
              insert into precinct_split_registered_voter_counts (election_id, precinct_id, split_id, count, has_party_breakdown)
              values (?, ?, ?, ?, ?)
            `,
            electionId,
            precinctId,
            splitId,
            count.total,
            count.byParty === undefined ? 0 : 1
          );
          for (const row of toPartyRegisteredVoterCountRows(splitId, count)) {
            this.client.run(
              `
                insert into precinct_split_party_registered_voter_counts (election_id, precinct_id, split_id, party_id, count)
                values (?, ?, ?, ?, ?)
              `,
              electionId,
              precinctId,
              splitId,
              row.partyId,
              row.count
            );
          }
        }
      }
    }
  }

  /**
   * Replaces the registered voter counts of each listed precinct, clearing them
   * where `registeredVoterCounts` is omitted. Unlisted precincts are unchanged.
   */
  updateRegisteredVoterCounts(
    electionId: Id,
    precincts: readonly PrecinctRegisteredVoterCounts[]
  ): void {
    this.client.transaction(() => {
      for (const { precinctId, registeredVoterCounts } of precincts) {
        for (const table of [
          'precinct_registered_voter_counts',
          'precinct_split_registered_voter_counts',
          'precinct_party_registered_voter_counts',
          'precinct_split_party_registered_voter_counts',
        ]) {
          this.client.run(
            `delete from ${table} where election_id = ? and precinct_id = ?`,
            electionId,
            precinctId
          );
        }
        if (registeredVoterCounts) {
          this.setRegisteredVoterCounts(electionId, {
            [precinctId]: registeredVoterCounts,
          });
        }
      }
    });
  }

  getRegisteredVoterCounts(
    electionId: Id
  ): ElectionRegisteredVoterCountsByParty | undefined {
    const precinctRows = this.client.all(
      `
      select
        precinct_id as precinctId,
        count,
        has_party_breakdown as hasPartyBreakdown
      from precinct_registered_voter_counts
      where election_id = ?
      `,
      electionId
    ) as Array<{ precinctId: string; count: number; hasPartyBreakdown: 0 | 1 }>;

    const splitRows = this.client.all(
      `
      select
        precinct_id as precinctId,
        split_id as splitId,
        count,
        has_party_breakdown as hasPartyBreakdown
      from precinct_split_registered_voter_counts
      where election_id = ?
      `,
      electionId
    ) as Array<{
      precinctId: string;
      splitId: string;
      count: number;
      hasPartyBreakdown: 0 | 1;
    }>;

    if (precinctRows.length === 0 && splitRows.length === 0) {
      return undefined;
    }

    const precinctBreakdowns = groupPartyRegisteredVoterCounts(
      this.client.all(
        `
        select precinct_id as id, party_id as partyId, count
        from precinct_party_registered_voter_counts
        where election_id = ?
        `,
        electionId
      ) as PartyRegisteredVoterCountRow[]
    );
    const splitBreakdowns = groupPartyRegisteredVoterCounts(
      this.client.all(
        `
        select split_id as id, party_id as partyId, count
        from precinct_split_party_registered_voter_counts
        where election_id = ?
        `,
        electionId
      ) as PartyRegisteredVoterCountRow[]
    );

    const counts: ElectionRegisteredVoterCountsByParty = {};
    for (const { precinctId, count, hasPartyBreakdown } of precinctRows) {
      counts[precinctId] = buildRegisteredVoterCount(
        count,
        hasPartyBreakdown === 1,
        precinctBreakdowns.get(precinctId)
      );
    }
    for (const { precinctId, splitId, count, hasPartyBreakdown } of splitRows) {
      const existing = counts[precinctId];
      assert(
        existing === undefined || isSplitCounts(existing),
        `Precinct ${precinctId} has both a flat count and split counts`
      );
      const splitCount = buildRegisteredVoterCount(
        count,
        hasPartyBreakdown === 1,
        splitBreakdowns.get(splitId)
      );
      if (existing === undefined) {
        counts[precinctId] = { splits: { [splitId]: splitCount } };
      } else {
        existing.splits[splitId] = splitCount;
      }
    }
    return ElectionRegisteredVoterCountsByPartySchema.parse(counts);
  }

  /**
   * Asserts that an election with the given ID exists and is not deleted.
   */
  assertElectionExists(electionId: Id): void {
    const election = this.client.one(
      `
        select id from elections
        where id = ?
      `,
      electionId
    ) as { id: Id } | undefined;

    if (!election) {
      throw new Error(`Election not found: ${electionId}`);
    }
  }

  /**
   * Sets the id for the current election
   */
  setCurrentElectionId(currentElectionId?: Id): void {
    if (currentElectionId) {
      this.client.run(
        'update settings set current_election_id = ?',
        currentElectionId
      );
    } else {
      this.client.run('update settings set current_election_id = NULL');
    }
  }

  getAppMode(): AppMode {
    return 'host';
  }

  /**
   * Gets the id for the current election
   */
  getCurrentElectionId(): Optional<Id> {
    const { currentElectionId } = this.client.one(
      `
      select current_election_id as currentElectionId from settings
    `
    ) as { currentElectionId: Id | null };

    return currentElectionId ?? undefined;
  }

  /**
   * Gets the machine state setting that the workspace's data was created under
   */
  getMachineState(): Optional<string> {
    const { machineState } = this.client.one(
      'select machine_state as machineState from settings'
    ) as { machineState: string | null };
    return machineState ?? undefined;
  }

  /**
   * Records the machine state setting that the workspace's data is created under
   */
  setMachineState(machineState?: string): void {
    this.client.run(
      'update settings set machine_state = ?',
      machineState ?? null
    );
  }

  /**
   * Retrieves the election key (used for auth) for the current election. This
   * method is faster than than {@link getElection} and thus more appropriate
   * for use during auth polling.
   */
  getElectionKey(electionId: Id): ElectionKey {
    const result = this.client.one(
      `
      select
        election_data ->> 'id' as id,
        election_data ->> 'date' as date
      from elections
      where id = ?
      `,
      electionId
    ) as { id: ElectionId; date: string };

    return {
      id: result.id,
      date: new DateWithoutTime(result.date),
    };
  }

  /**
   * Retrieves the system settings for the current election.
   */
  getSystemSettings(electionId: Id): SystemSettings {
    const result = this.client.one(
      `
      select system_settings_data as systemSettingsData
      from elections
      where id = ?
      `,
      electionId
    ) as { systemSettingsData: string };

    return safeParseSystemSettings(result.systemSettingsData).unsafeUnwrap();
  }

  /**
   * Adds a subset of the election definition, normalized, to the database. While
   * the data is already in the election data blob, we want to be able to join on
   * and query the data.
   */
  private createElectionMetadataRecords(p: {
    electionId: Id;
    electionPackage: ParsedElectionPackage;
  }): void {
    const { electionId, electionPackage } = p;
    const { election } = electionPackage.electionDefinition;

    this.addVotingMethodRecords({ electionId });

    for (const precinct of election.precincts) {
      this.createPrecinctRecord({ electionId, precinct });
    }

    for (const [sortIndex, contest] of election.contests.entries()) {
      this.createContestRecord({ electionId, contest, sortIndex });
    }

    for (const ballotStyleGroup of getGroupedBallotStyles(
      election.ballotStyles
    )) {
      this.createBallotStyleRecord({ electionId, ballotStyleGroup });
      for (const precinctId of ballotStyleGroup.precincts) {
        this.createBallotStylePrecinctLinkRecord({
          electionId,
          ballotStyleGroupId: ballotStyleGroup.id,
          precinctId,
        });
      }
      for (const districtId of ballotStyleGroup.districts) {
        this.createBallotStyleDistrictLinkRecord({
          electionId,
          ballotStyleGroupId: ballotStyleGroup.id,
          districtId,
        });
      }
    }

    const registeredVoterCounts =
      electionPackage.registeredVoterCountsByParty ??
      (electionPackage.registeredVoterCounts &&
        fromTotalRegisteredVoterCounts(electionPackage.registeredVoterCounts));
    if (registeredVoterCounts) {
      this.setRegisteredVoterCounts(electionId, registeredVoterCounts);
    }
  }

  /**
   * Adds a row to the `precincts` table for the given ballot style.
   */
  private createPrecinctRecord({
    electionId,
    precinct,
  }: {
    electionId: Id;
    precinct: Precinct;
  }): void {
    this.client.run(
      `
        insert into precincts (
          election_id,
          id,
          name
        ) values (
          ?, ?, ?
        )
      `,
      electionId,
      precinct.id,
      precinct.name
    );
  }

  /**
   * Adds a row to the `ballot_styles` table for the given ballot style.
   */
  private createBallotStyleRecord({
    electionId,
    ballotStyleGroup,
  }: {
    electionId: Id;
    ballotStyleGroup: BallotStyleGroup;
  }): void {
    const params = [electionId, ballotStyleGroup.id];
    if (ballotStyleGroup.partyId) {
      params.push(ballotStyleGroup.partyId);
    }

    this.client.run(
      `
        insert into ballot_styles (
          election_id,
          group_id,
          party_id
        ) values (
          ?, ?, ${ballotStyleGroup.partyId ? '?' : 'null'}
        )
      `,
      ...params
    );
  }

  /**
   * Adds link record representing the association between a ballot style and a precinct.
   */
  private createBallotStylePrecinctLinkRecord({
    electionId,
    ballotStyleGroupId,
    precinctId,
  }: {
    electionId: Id;
    ballotStyleGroupId: BallotStyleGroupId;
    precinctId: PrecinctId;
  }): void {
    this.client.run(
      `
        insert into ballot_styles_to_precincts (
          election_id,
          ballot_style_group_id,
          precinct_id
        ) values (
          ?, ?, ?
        )
      `,
      electionId,
      ballotStyleGroupId,
      precinctId
    );
  }

  /**
   * Adds link record representing the association between a ballot style and a district.
   */
  private createBallotStyleDistrictLinkRecord({
    electionId,
    ballotStyleGroupId,
    districtId,
  }: {
    electionId: Id;
    ballotStyleGroupId: BallotStyleGroupId;
    districtId: DistrictId;
  }): void {
    this.client.run(
      `
          insert into ballot_styles_to_districts (
            election_id,
            ballot_style_group_id,
            district_id
          ) values (
            ?, ?, ?
          )
        `,
      electionId,
      ballotStyleGroupId,
      districtId
    );
  }

  /**
   * Adds record for an election contest.
   */
  private createContestRecord({
    electionId,
    contest,
    sortIndex,
  }: {
    electionId: Id;
    contest: Contest;
    sortIndex: number;
  }): void {
    this.client.run(
      `
            insert into contests (
              election_id,
              id,
              district_id,
              party_id,
              sort_index
            ) values (
              ?, ?, ?, ?, ?
            )
          `,
      electionId,
      contest.id,
      contest.districtId,
      contest.type === 'candidate' ? (contest.partyId ?? null) : null,
      sortIndex
    );
  }

  /**
   * Ballot style candidate orderings, or `null` if not found.
   */
  getCandidateOrderings(p: {
    ballotStyleGroupId: string;
    electionId: string;
  }): CandidateOrderings | null {
    const row = this.client.one(
      `
        select orderings from candidate_orderings
        where election_id = ? and ballot_style_group_id = ?
      `,
      p.electionId,
      p.ballotStyleGroupId
    ) as { orderings: string } | undefined;

    if (!row) return null;

    return unsafeParseJson(row.orderings, CandidateOrderingsSchema);
  }

  private async importCandidateOrderings(p: {
    batchSize?: number;
    election: Election;
    electionId: string;
    settings: SystemSettings;
    zip: ElectionPackageZip;
  }): Promise<Result<void, ElectionPackageError>> {
    const { electionId } = p;

    if (!p.settings.splitElectionDefinition) {
      return this.withTransaction(() => {
        const seenGroupIds = new Set<BallotStyleGroupId>();
        for (const b of p.election.ballotStyles) {
          if (seenGroupIds.has(b.groupId)) continue;
          seenGroupIds.add(b.groupId);

          if (!b.orderedCandidatesByContest) continue;

          // Orderings are validated while parsing the single-file election.
          this.addValidCandidateOrderings({
            electionId,
            ballotOrderings: {
              ballotStyleGroupId: b.groupId,
              orderings: b.orderedCandidatesByContest,
            },
          });
        }

        return ok();
      });
    }

    const contestsById = new Map(p.election.contests.map((c) => [c.id, c]));
    const validGroupIds = new Set(
      p.election.ballotStyles.map((b) => b.groupId)
    );
    const seenGroupIds = new Set<BallotStyleGroupId>();

    // Raw JSON orderings are < 20 KB in well-formed packages at the high end of
    // current supported scale. This batch size leaves ample wiggle room for
    // extreme cases at the edges of our system limits.
    const DEFAULT_BATCH_SIZE = 10;

    // Imported in synchronous batch transactions, since there may be
    // networking-related DB activity happening concurrently:
    const batchSize = p.batchSize || DEFAULT_BATCH_SIZE;
    const batch: BallotCandidateOrderings[] = [];

    const orderingsStream = safeStreamElectionPackageJsonlEntry(
      p.zip,
      ElectionPackageFileName.CANDIDATE_ORDERINGS,
      BallotCandidateOrderingsSchema
    );
    for await (const entryResult of orderingsStream) {
      if (entryResult.isErr()) {
        return err({
          type: 'invalid-election',
          message: entryResult.err().message,
        });
      }
      const entry = entryResult.ok();

      if (seenGroupIds.has(entry.ballotStyleGroupId)) {
        return err({
          type: 'invalid-election',
          message: [
            `duplicate candidate orderings for`,
            `ballot style group '${entry.ballotStyleGroupId}`,
          ].join(' '),
        });
      }
      seenGroupIds.add(entry.ballotStyleGroupId);

      if (!validGroupIds.has(entry.ballotStyleGroupId)) {
        return err({
          type: 'invalid-election',
          message: `invalid ballot style group ID '${entry.ballotStyleGroupId}'`,
        });
      }

      const [firstError] = validateCandidateOrderings({
        contestsById,
        orderings: entry.orderings,
      });

      if (firstError) {
        const { contestId, message, candidateId } = firstError;

        const path = [
          `ballot style group '${entry.ballotStyleGroupId}'`,
          `contest '${contestId}'`,
        ];
        if (candidateId) path.push(`candidate '${candidateId}'`);

        return err({
          type: 'invalid-election',
          message: `invalid candidate ordering for ${path.join(', ')}: ${message}`,
        });
      }

      batch.push(entry);

      if (batch.length === batchSize) {
        this.addValidCandidateOrderingsBatch({ electionId, batch });
        batch.length = 0;
      }
    }

    this.addValidCandidateOrderingsBatch({ electionId, batch });

    return ok();
  }

  private async calculateMaxSheetsPerBallot(
    zip: ElectionPackageZip,
    election: Election,
    settings: SystemSettings
  ): Promise<Result<number, ElectionPackageError>> {
    if (!settings.splitElectionDefinition) {
      let max = 0;
      for (const b of election.ballotStyles) {
        if (!b.ballotPositions) continue;
        max = Math.max(max, b.ballotPositions.length);
      }
      return ok(max);
    }

    const positionsStream = safeStreamElectionPackageJsonlEntry(
      zip,
      ElectionPackageFileName.BALLOT_POSITIONS,
      BallotPositionsSchema
    );
    let max = 0;
    for await (const pos of positionsStream) {
      if (pos.isErr()) {
        return err({
          type: 'invalid-election',
          message: pos.err().message,
        });
      }
      max = Math.max(max, pos.ok().positions.length);
    }
    return ok(max);
  }

  private addValidCandidateOrderingsBatch(p: {
    electionId: string;
    batch: BallotCandidateOrderings[];
  }): void {
    this.withTransaction(() => {
      const { electionId } = p;
      for (const ballotOrderings of p.batch) {
        this.addValidCandidateOrderings({ electionId, ballotOrderings });
      }
    });
  }

  private addValidCandidateOrderings(p: {
    electionId: string;
    ballotOrderings: BallotCandidateOrderings;
  }): void {
    this.client.run(
      `
        insert into candidate_orderings
          (election_id, ballot_style_group_id, orderings)
        values
          (?, ?, ?)
      `,
      p.electionId,
      p.ballotOrderings.ballotStyleGroupId,
      JSON.stringify(p.ballotOrderings.orderings)
    );
  }

  /**
   * Adds link record representing the association between a ballot style and a precinct.
   */
  private addVotingMethodRecords({ electionId }: { electionId: Id }): void {
    const votingMethods = Tabulation.SUPPORTED_VOTING_METHODS.filter(
      (method) =>
        method !== 'early_voting' || this.isEarlyVotingEnabled(electionId)
    );
    const params: Bindable[] = [];
    for (const votingMethod of votingMethods) {
      params.push(electionId, votingMethod);
    }

    this.client.run(
      `
          insert into voting_methods (
            election_id,
            voting_method
          )
          values
            ${votingMethods.map(() => '(?, ?)').join(',\n')}
        `,
      ...params
    );
  }

  /**
   * Given the group by and filter of a tabulation operation, this method returns
   * what the expected groups would be. Ignores batch and scanner components which
   * are not currently supported. A polling place filter restricts the groups to
   * the precincts the polling places cover.
   */
  getTabulationGroups({
    electionId,
    election,
    groupBy = {},
    filter = {},
  }: {
    electionId: Id;
    election: Election;
    groupBy?: Tabulation.GroupBy;
    filter?: Tabulation.Filter;
  }): Tabulation.GroupSpecifier[] {
    const whereParts = ['ballot_styles.election_id = ?'];
    const params: Bindable[] = [electionId];
    if (filter.ballotStyleGroupIds) {
      whereParts.push(
        `ballot_styles.group_id in ${asQueryPlaceholders(
          filter.ballotStyleGroupIds
        )}`
      );
      params.push(...filter.ballotStyleGroupIds);
    }

    if (filter.partyIds) {
      const primaryType = getPrimaryElectionType(election);

      // Combined ballot primaries handled below
      if (primaryType !== 'combined') {
        const f = partyFilterSql({ primaryType, partyIds: filter.partyIds });
        whereParts.push(f.clause);
        params.push(...f.params);
      }
    }

    const precinctIds = getFilterPrecinctIds(election, filter);
    if (precinctIds) {
      whereParts.push(
        `ballot_styles_to_precincts.precinct_id in ${asQueryPlaceholders(
          precinctIds
        )}`
      );
      params.push(...precinctIds);
    }
    if (filter.votingMethods) {
      whereParts.push(
        `voting_methods.voting_method in ${asQueryPlaceholders(
          filter.votingMethods
        )}`
      );
      params.push(...filter.votingMethods);
    }

    const selectParts: string[] = [];
    const groupByParts: string[] = [];
    const sortByParts: string[] = [];
    if (groupBy.groupByPrecinct) {
      selectParts.push('precincts.id as precinctId');
      groupByParts.push('precinctId');
      sortByParts.push('precincts.name');
    }
    if (groupBy.groupByParty) {
      selectParts.push('ballot_styles.party_id as partyId');
      groupByParts.push('partyId');
    }
    if (groupBy.groupByBallotStyle) {
      selectParts.push('ballot_styles.group_id as ballotStyleGroupId');
      groupByParts.push('ballotStyleGroupId');
    }
    if (groupBy.groupByVotingMethod) {
      selectParts.push('voting_methods.voting_method as votingMethod');
      groupByParts.push('votingMethod');
      sortByParts.push(
        `CASE voting_methods.voting_method WHEN 'early_voting' THEN 1 WHEN 'precinct' THEN 2 WHEN 'absentee' THEN 3 END`
      );
    }

    const query = `
      select
          ${['1 as universalGroup', ...selectParts].join(',\n')}
        from ballot_styles
        inner join ballot_styles_to_precincts on
          ballot_styles_to_precincts.election_id = ballot_styles.election_id and
          ballot_styles_to_precincts.ballot_style_group_id = ballot_styles.group_id
        inner join precincts on
          ballot_styles_to_precincts.election_id = precincts.election_id and
          ballot_styles_to_precincts.precinct_id = precincts.id
        inner join voting_methods on
          voting_methods.election_id = ballot_styles.election_id
        where ${whereParts.join(' and ')}
        group by
          ${['universalGroup', ...groupByParts].join(',\n')}
        order by
          ${['universalGroup', ...sortByParts].join(',\n')}
    `;

    const groups = (
      this.client.all(query, ...params) as Array<
        Partial<Omit<Tabulation.GroupSpecifier, 'partyId'>> & {
          universalGroup: number;
          precinctSortIndex?: number;
          partyId?: string | null;
        }
      >
    ).map(
      // oxlint-disable-next-line @typescript-eslint/no-unused-vars
      ({ universalGroup, precinctSortIndex, partyId, ...groupSpecifier }) => ({
        ...groupSpecifier,
        partyId: groupBy.groupByParty
          ? getTabulationPartyGroupId({ election, partyId })
          : undefined,
      })
    );

    // In combined ballot primary elections, ballot styles in the db don't have party IDs.
    // Instead, each CVR's party is inferred from its votes. So we need to
    // manually create group specifiers for each party.
    let expandedGroups = groups;
    if (isCombinedBallotPrimary(election) && groupBy.groupByParty) {
      const partyIds = [
        ...unique(partisanContests(election).map((contest) => contest.partyId)),
        Tabulation.NO_PARTY_ID,
      ].filter(
        (partyId) =>
          !filter.partyIds ||
          filter.partyIds.some((id) => deepEqual(id, partyId))
      );
      expandedGroups = expandedGroups.flatMap((group) =>
        partyIds.map((partyId) => ({ ...group, partyId }))
      );
    }

    // Every group has both reporting statuses, so that counted and not
    // counted rows always appear and sum to the ballots read
    if (groupBy.groupByReportingStatus) {
      const reportingStatuses = Tabulation.REPORTING_STATUSES.filter(
        (status) => !filter.reportingStatus || status === filter.reportingStatus
      );
      expandedGroups = expandedGroups.flatMap((group) =>
        reportingStatuses.map((reportingStatus) => ({
          ...group,
          reportingStatus,
        }))
      );
    }

    return expandedGroups;
  }

  /**
   * Given a tabulation filter, returns the set of contests that would be
   * included on possible ballots.
   */
  getFilteredContests({
    election,
    electionId,
    filter = {},
  }: {
    election: Election;
    electionId: Id;
    filter?: Tabulation.Filter;
  }): ContestId[] {
    const whereParts = ['contests.election_id = ?'];
    const ballotStyleParams: Bindable[] = [electionId];
    if (filter.ballotStyleGroupIds) {
      whereParts.push(
        `ballot_styles.group_id in ${asQueryPlaceholders(
          filter.ballotStyleGroupIds
        )}`
      );
      ballotStyleParams.push(...filter.ballotStyleGroupIds);
    }

    if (filter.partyIds) {
      const primaryType = getPrimaryElectionType(election);
      assert(primaryType !== 'combined');

      const f = partyFilterSql({ primaryType, partyIds: filter.partyIds });
      whereParts.push(f.clause);
      ballotStyleParams.push(...f.params);
    }

    const precinctIds = getFilterPrecinctIds(election, filter);
    if (precinctIds) {
      whereParts.push(
        `ballot_styles_to_precincts.precinct_id in ${asQueryPlaceholders(
          precinctIds
        )}`
      );
      ballotStyleParams.push(...precinctIds);
    }

    // Closed primary ballot styles only include nonpartisan contests and, for
    // partisan styles, contests matching their party ID.
    if (getPrimaryElectionType(election) === 'closed') {
      whereParts.push(
        `(contests.party_id is null or ballot_styles.party_id = contests.party_id)`
      );
    }

    const query = `
      select contests.id as contestId, contests.sort_index as sortIndex
      from contests
      inner join ballot_styles_to_districts on
        ballot_styles_to_districts.election_id = ? and
        ballot_styles_to_districts.district_id = contests.district_id
      inner join ballot_styles on
        ballot_styles.election_id = ? and
        ballot_styles.group_id = ballot_styles_to_districts.ballot_style_group_id
      inner join ballot_styles_to_precincts on
        ballot_styles_to_precincts.election_id = ? and
        ballot_styles_to_precincts.ballot_style_group_id = ballot_styles.group_id
      where
        ${whereParts.join(' and\n')}
      group by contestId, sortIndex
      order by sortIndex
    `;

    return (
      this.client.all(
        query,
        electionId,
        electionId,
        electionId,
        ...ballotStyleParams
      ) as Array<{
        contestId: ContestId;
      }>
    ).map(({ contestId }) => contestId);
  }

  getCastVoteRecordFileByHash(
    electionId: Id,
    sha256Hash: string
  ): Optional<Id> {
    return (
      this.client.one(
        `
        select id
        from cvr_files
        where election_id = ?
          and sha256_hash = ?
      `,
        electionId,
        sha256Hash
      ) as { id: Id } | undefined
    )?.id;
  }

  getCastVoteRecordCount(electionId: Id): number {
    return (
      this.client.one(
        `
          select count(*) as cvrCount
          from cvrs
          where election_id = ?
        `,
        electionId
      ) as { cvrCount: number }
    ).cvrCount;
  }

  getCastVoteRecordCountByFileId(fileId: Id): number {
    return (
      this.client.one(
        `
          select count(cvr_id) as alreadyPresent
          from cvr_file_entries
          where cvr_file_id = ?
        `,
        fileId
      ) as { alreadyPresent: number }
    ).alreadyPresent;
  }

  addCastVoteRecordFileRecord({
    id,
    electionId,
    isTestMode,
    filename,
    exportedTimestamp,
    scannerIds,
    pollingPlaceIds,
    batchIds,
    source,
  }: {
    id: Id;
    electionId: Id;
    isTestMode: boolean;
    filename: string;
    exportedTimestamp: Iso8601Timestamp;
    scannerIds: Set<string>;
    pollingPlaceIds: Set<string>;
    batchIds: string[];
    /**
     * Where the file came from. A USB export carries the hash of its signed
     * metadata, which detects re-imports of the same export; a network
     * transfer has no export signature and is deduplicated by (scanner,
     * batch) instead.
     */
    source:
      | { type: 'usb'; sha256Hash: string }
      | { type: 'network'; scannerId: string; batchId: string };
  }): void {
    if (source.type === 'usb') {
      assert(source.sha256Hash.length > 0, 'USB imports must record a hash');
    }
    this.client.run(
      `
        insert into cvr_files (
          id,
          election_id,
          is_test_mode,
          filename,
          export_timestamp,
          precinct_ids,
          scanner_ids,
          polling_place_ids,
          batch_ids,
          sha256_hash,
          source,
          network_scanner_id,
          network_batch_id
        ) values (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
      `,
      id,
      electionId,
      asSqliteBool(isTestMode),
      filename,
      exportedTimestamp,
      JSON.stringify([]),
      JSON.stringify([...scannerIds]),
      JSON.stringify([...pollingPlaceIds]),
      JSON.stringify(batchIds),
      source.type === 'usb' ? source.sha256Hash : null,
      source.type,
      source.type === 'network' ? source.scannerId : null,
      source.type === 'network' ? source.batchId : null
    );
  }

  /**
   * Stages (or replaces) one validated cast vote record for a pending import,
   * keyed by the scanner and batch it belongs to. Staged records are
   * invisible to every other consumer until the import is finalized and they
   * move into the real tables.
   */
  upsertStagedCvr({
    electionId,
    scannerId,
    batchId,
    ballotId,
    cvrData,
  }: {
    electionId: Id;
    scannerId: string;
    batchId: string;
    ballotId: string;
    cvrData: string;
  }): void {
    this.client.run(
      `
        insert into cvrs_staging (
          election_id, scanner_id, batch_id, ballot_id, cvr_data
        ) values (?, ?, ?, ?, ?)
        on conflict (election_id, scanner_id, batch_id, ballot_id)
        do update set cvr_data = excluded.cvr_data
      `,
      electionId,
      scannerId,
      batchId,
      ballotId,
      cvrData
    );
  }

  /**
   * Counts the staged cast vote records for one pending import.
   */
  getStagedCvrCount(
    electionId: Id,
    scannerId: string,
    batchId: string
  ): number {
    const row = this.client.one(
      `
        select count(*) as count from cvrs_staging
        where election_id = ? and scanner_id = ? and batch_id = ?
      `,
      electionId,
      scannerId,
      batchId
    ) as { count: number };
    return row.count;
  }

  /**
   * Returns the staged cast vote records for one pending import.
   */
  getStagedCvrs(
    electionId: Id,
    scannerId: string,
    batchId: string
  ): Array<{ ballotId: string; cvrData: string }> {
    return this.client.all(
      `
        select ballot_id as ballotId, cvr_data as cvrData
        from cvrs_staging
        where election_id = ? and scanner_id = ? and batch_id = ?
        order by ballot_id
      `,
      electionId,
      scannerId,
      batchId
    ) as Array<{ ballotId: string; cvrData: string }>;
  }

  /**
   * Deletes one pending import's staged cast vote records.
   */
  deleteStagedCvrs(electionId: Id, scannerId: string, batchId: string): void {
    this.client.run(
      `
        delete from cvrs_staging
        where election_id = ? and scanner_id = ? and batch_id = ?
      `,
      electionId,
      scannerId,
      batchId
    );
  }

  /**
   * Like {@link addBallotImage}, but moves an already-written (and already
   * hash-verified) image file into place instead of writing a buffer —
   * cheap enough to run inside the finalize transaction.
   */
  addBallotImageFromFile({
    cvrId,
    electionDefinitionId,
    imageFilePath,
    pageLayout,
    side,
  }: {
    cvrId: Id;
    electionDefinitionId: string;
    imageFilePath: string;
    pageLayout?: BallotPageLayout;
    side: Side;
  }): void {
    const ballotImagePath = this.getBallotImageFilePath(
      electionDefinitionId,
      cvrId,
      side
    );
    mkdirSync(dirname(ballotImagePath), { recursive: true });
    renameSync(imageFilePath, ballotImagePath);
    this.client.run(
      `
      insert into ballot_images (
        cvr_id,
        side,
        layout
      ) values (
        ?, ?, ?
      )
    `,
      cvrId,
      side,
      pageLayout ? JSON.stringify(pageLayout) : null
    );
  }

  /**
   * Looks up the import record for a network CVR transfer from the given
   * scanner and batch, if one exists. Because a transfer's import is a
   * single atomic transaction, an existing record is always a completed
   * import.
   */
  getNetworkCvrImportId(
    electionId: Id,
    scannerId: string,
    batchId: string
  ): Optional<Id> {
    const row = this.client.one(
      `
        select id
        from cvr_files
        where
          election_id = ?
          and source = 'network'
          and network_scanner_id = ?
          and network_batch_id = ?
      `,
      electionId,
      scannerId,
      batchId
    ) as { id: Id } | undefined;
    return row?.id;
  }

  /**
   * IDs of the given scanner's batches that were imported over the network
   * for the given election.
   */
  getNetworkCvrImportBatchIds(electionId: Id, scannerId: string): string[] {
    const rows = this.client.all(
      `
        select network_batch_id as batchId
        from cvr_files
        where
          election_id = ?
          and source = 'network'
          and network_scanner_id = ?
      `,
      electionId,
      scannerId
    ) as Array<{ batchId: string }>;
    return rows.map((row) => row.batchId);
  }

  updateCastVoteRecordFileRecord({
    id,
    precinctIds,
  }: {
    id: Id;
    precinctIds: Set<string>;
  }): void {
    this.client.run(
      `
        update cvr_files
        set
          precinct_ids = ?
        where id = ?
      `,
      JSON.stringify([...precinctIds]),
      id
    );
  }

  /**
   * Adds a CVR file entry record and returns its ID. If a CVR file entry with
   * the same contents has already been added, returns the ID of that record and
   * merely associates `cvrFileId` with it.
   */
  addCastVoteRecordFileEntry({
    electionId,
    cvrFileId,
    ballotId,
    cvr,
    adjudicationFlags,
  }: {
    electionId: Id;
    cvrFileId: Id;
    ballotId: BallotId;
    cvr: Omit<Tabulation.CastVoteRecord, 'scannerId'>;
    adjudicationFlags: CastVoteRecordAdjudicationFlags;
  }): Result<
    { cvrId: Id; isNew: boolean },
    {
      type: 'ballot-id-already-exists-with-different-data';
    }
  > {
    const cvrSheetNumber = cvr.card.sheetNumber ?? null;
    const serializedVotes = JSON.stringify(cvr.votes);
    const serializedMarkScores = JSON.stringify(cvr.markScores);
    const existingCvr = this.client.one(
      `
        select
          id,
          ballot_style_group_id as ballotStyleGroupId,
          ballot_type as ballotType,
          batch_id as batchId,
          precinct_id as precinctId,
          sheet_number as sheetNumber,
          votes,
          mark_scores as markScores
        from cvrs
        where
          election_id = ? and
          ballot_id = ?
      `,
      electionId,
      ballotId
    ) as
      | {
          id: Id;
          ballotStyleGroupId: string;
          ballotType: BallotType;
          batchId: string;
          precinctId: string;
          sheetNumber: number | null;
          votes: string;
          markScores: string;
        }
      | undefined;

    const cvrId = existingCvr?.id ?? uuid();
    if (existingCvr) {
      // Existing cast vote records are expected, but existing cast vote records
      // with new data indicate a bad or inappropriately manipulated file
      if (
        !(
          existingCvr.ballotStyleGroupId === cvr.ballotStyleGroupId &&
          existingCvr.ballotType === cvr.votingMethod &&
          existingCvr.batchId === cvr.batchId &&
          existingCvr.precinctId === cvr.precinctId &&
          existingCvr.sheetNumber === cvrSheetNumber &&
          existingCvr.votes === serializedVotes
        )
      ) {
        return err({
          type: 'ballot-id-already-exists-with-different-data',
        });
      }
    } else {
      // Insert new cast vote record metadata and votes
      this.client.run(
        `
        insert into cvrs (
          id,
          election_id,
          ballot_id,
          ballot_style_group_id,
          ballot_type,
          batch_id,
          precinct_id,
          card_type,
          sheet_number,
          votes,
          mark_scores,
          is_blank,
          has_overvote,
          has_undervote,
          has_write_in,
          has_marginal_mark,
          has_crossover_vote
        ) values (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
      `,
        cvrId,
        electionId,
        ballotId,
        cvr.ballotStyleGroupId,
        cvr.votingMethod,
        cvr.batchId,
        cvr.precinctId,
        cvr.card.type,
        cvrSheetNumber,
        serializedVotes,
        serializedMarkScores,
        asSqliteBool(adjudicationFlags.isBlank),
        asSqliteBool(adjudicationFlags.hasOvervote),
        asSqliteBool(adjudicationFlags.hasUndervote),
        asSqliteBool(adjudicationFlags.hasWriteIn),
        asSqliteBool(adjudicationFlags.hasMarginalMark),
        asSqliteBool(adjudicationFlags.hasCrossoverVote)
      );
    }

    // Whether the cast vote record itself is new or not, associate it with the new file.
    this.client.run(
      `
        insert or ignore into cvr_file_entries (
          cvr_file_id,
          cvr_id
        ) values (
          ?, ?
        )
      `,
      cvrFileId,
      cvrId
    );

    return ok({ cvrId, isNew: !existingCvr });
  }

  addBallotImage({
    cvrId,
    electionDefinitionId,
    imageData,
    pageLayout,
    side,
  }: {
    cvrId: Id;
    electionDefinitionId: string;
    imageData: Buffer;
    pageLayout?: BallotPageLayout;
    side: Side;
  }): void {
    const ballotImagePath = this.getBallotImageFilePath(
      electionDefinitionId,
      cvrId,
      side
    );
    mkdirSync(dirname(ballotImagePath), { recursive: true });
    writeFileSync(ballotImagePath, imageData);
    this.client.run(
      `
      insert into ballot_images (
        cvr_id,
        side,
        layout
      ) values (
        ?, ?, ?
      )
    `,
      cvrId,
      side,
      pageLayout ? JSON.stringify(pageLayout) : null
    );
  }

  private getBallotImageFilePath(
    electionDefinitionId: string,
    cvrId: Id,
    side: Side
  ): string {
    assert(
      !electionDefinitionId.includes(sep),
      `Election definition ID contains a path separator: ${electionDefinitionId}`
    );
    assert(!cvrId.includes(sep), `CVR ID contains a path separator: ${cvrId}`);
    return join(
      this.ballotImagesPath,
      electionDefinitionId,
      `${cvrId}-${side}`
    );
  }

  /**
   * Deletes all ballot image files from the ballot images directory. Called when the store is
   * reset (e.g., on unconfigure).
   */
  async clearBallotImages(): Promise<void> {
    await rm(this.ballotImagesPath, { recursive: true, force: true });
    await mkdir(this.ballotImagesPath, { recursive: true });
  }

  /**
   * Deletes all election package files from the election packages directory. Called when the store
   * is reset (e.g., on unconfigure).
   */
  async clearElectionPackages(): Promise<void> {
    await rm(this.electionPackagesPath, { recursive: true, force: true });
    await mkdir(this.electionPackagesPath, { recursive: true });
  }

  addScannerBatch(scannerBatch: ScannerBatch): void {
    this.client.run(
      `
      insert or ignore into scanner_batches (
        id,
        label,
        scanner_id,
        election_id,
        scanner_machine_type,
        ballot_casting_mode,
        polling_place_id,
        started_at
      ) values (
        ?, ?, ?, ?, ?, ?, ?, ?
      )
    `,
      scannerBatch.batchId,
      scannerBatch.label,
      scannerBatch.scannerId,
      scannerBatch.electionId,
      scannerBatch.scannerMachineType ?? null,
      scannerBatch.ballotCastingMode ?? null,
      scannerBatch.pollingPlaceId,
      scannerBatch.startedAt
    );
  }

  /**
   * Gets the distinct polling place IDs associated with central scanner
   * batches that contain at least one cast vote record. Used for live reports.
   */
  getCentralScanPollingPlaceIds(electionId: string): string[] {
    return (
      this.client.all(
        `
        select distinct polling_place_id as pollingPlaceId
        from scanner_batches
        where
          election_id = ? and
          scanner_machine_type = 'central' and
          exists (
            select 1 from cvrs
            where cvrs.election_id = scanner_batches.election_id
              and cvrs.batch_id = scanner_batches.id
          )
        order by polling_place_id
      `,
        electionId
      ) as Array<{ pollingPlaceId: string }>
    ).map((row) => row.pollingPlaceId);
  }

  getScannerBatches(electionId: string): ScannerBatch[] {
    return (
      this.client.all(
        `
        select
          id as batchId,
          label as label,
          scanner_id as scannerId,
          election_id as electionId,
          scanner_machine_type as scannerMachineType,
          ballot_casting_mode as ballotCastingMode,
          polling_place_id as pollingPlaceId,
          started_at as startedAt
        from scanner_batches
        where
          election_id = ?
      `,
        electionId
      ) as ScannerBatch[]
    ).map((row) => ({
      ...row,
      scannerMachineType: row.scannerMachineType ?? undefined,
      ballotCastingMode: row.ballotCastingMode ?? undefined,
    }));
  }

  deleteEmptyScannerBatches(electionId: string): void {
    this.client.run(
      `
        delete from scanner_batches
        where election_id = ?
          and not exists (
            select 1 from cvrs
            where cvrs.batch_id = scanner_batches.id
              and cvrs.election_id = scanner_batches.election_id
          )
      `,
      electionId
    );
  }

  /**
   * Returns the current CVR file mode for the current election.
   */
  getCurrentCvrFileModeForElection(electionId: Id): CvrFileMode {
    const sampleCastVoteRecordFile = this.client.one(
      `
        select
          is_test_mode as isTestMode
        from cvr_files
        where
          election_id = ?
      `,
      electionId
    ) as { isTestMode: number } | undefined;

    if (!sampleCastVoteRecordFile) {
      return 'unlocked';
    }

    return sampleCastVoteRecordFile.isTestMode ? 'test' : 'official';
  }

  /**
   * Adds a write-in and returns its ID. Used when loading cast vote records.
   */
  addWriteIn({
    electionId,
    castVoteRecordId,
    contestId,
    optionId,
    isUndetected = false,
    isUnmarked = false,
    machineMarkedText = undefined,
  }: {
    electionId: Id;
    castVoteRecordId: Id;
    contestId: Id;
    optionId: Id;
    isUndetected?: boolean;
    isUnmarked?: boolean;
    machineMarkedText?: string;
  }): Id {
    const id = uuid();

    this.client.run(
      `
        insert into write_ins (
          id,
          election_id,
          cvr_id,
          contest_id,
          option_id,
          is_undetected,
          is_unmarked,
          machine_marked_text
        ) values (
          ?, ?, ?, ?, ?, ?, ?, ?
        )
      `,
      id,
      electionId,
      castVoteRecordId,
      contestId,
      optionId,
      asSqliteBool(isUndetected),
      asSqliteBool(isUnmarked),
      machineMarkedText || null
    );

    return id;
  }

  getAllBallotImagePaths(electionId: Id): string[] {
    // An election with no ballot images and an election that doesn't exist both
    // select zero rows below, and the difference matters: the first is a valid
    // backup, the second is a caller passing the wrong kind of id.
    this.assertElectionExists(electionId);

    const rows = this.client.all(
      `
      select
        bi.cvr_id as cvrId,
        bi.side,
        e.election_data ->> 'id' as electionDefinitionId
      from ballot_images bi
      join cvrs c on c.id = bi.cvr_id
      join elections e on e.id = c.election_id
      where e.id = ?
      `,
      electionId
    ) as Array<{ cvrId: string; side: Side; electionDefinitionId: string }>;
    return rows.map(({ cvrId, side, electionDefinitionId }) =>
      this.getBallotImageFilePath(electionDefinitionId, cvrId, side)
    );
  }

  /**
   * Returns the images and layouts for both sides of a ballot.
   */
  getBallotImagesAndLayouts({ cvrId }: { cvrId: Id }): SheetOf<{
    image: Buffer;
    layout?: BallotPageLayout;
  }> {
    const rows = this.client.all(
      `
      select
        bi.layout,
        bi.side,
        e.election_data ->> 'id' as electionDefinitionId
      from ballot_images bi
      join cvrs c on c.id = bi.cvr_id
      join elections e on e.id = c.election_id
      where bi.cvr_id = ?
      order by
        case bi.side when 'front' then 0 when 'back' then 1 end
      `,
      cvrId
    ) as Array<{
      layout?: string;
      side: Side;
      electionDefinitionId: string;
    }>;

    assert(rows.length === 2);
    const frontRow = assertDefined(rows[0]);
    const backRow = assertDefined(rows[1]);

    const parseRow = (row: {
      layout?: string;
      side: Side;
      electionDefinitionId: string;
    }): { image: Buffer; layout?: BallotPageLayout } => ({
      image: readFileSync(
        this.getBallotImageFilePath(row.electionDefinitionId, cvrId, row.side)
      ),
      layout: row.layout
        ? safeParseJson(row.layout, BallotPageLayoutSchema).unsafeUnwrap()
        : undefined,
    });

    return [parseRow(frontRow), parseRow(backRow)];
  }

  getCvrFiles(electionId: Id): CastVoteRecordFileRecord[] {
    debug('querying database for cvr file list');
    const results = this.client.all(
      `
      select
        cvr_files.id as id,
        filename,
        export_timestamp as exportTimestamp,
        count(cvr_file_entries.cvr_id) as numCvrsImported,
        polling_place_ids as pollingPlaceIds,
        precinct_ids as precinctIds,
        scanner_ids as scannerIds,
        sha256_hash as sha256Hash,
        source,
        datetime(cvr_files.created_at, 'localtime') as createdAt
      from cvr_files
      left join cvr_file_entries on cvr_file_entries.cvr_file_id = cvr_files.id
      where cvr_files.election_id = ?
      group by cvr_files.id
      order by export_timestamp desc
    `,
      electionId
    ) as Array<{
      id: Id;
      filename: string;
      exportTimestamp: string;
      numCvrsImported: number;
      pollingPlaceIds: string;
      precinctIds: string;
      scannerIds: string;
      sha256Hash: string | null;
      source: 'usb' | 'network';
      createdAt: string;
    }>;
    debug('queried database for cvr file list');

    return results
      .map((result) =>
        safeParse(CastVoteRecordFileRecordSchema, {
          id: result.id,
          electionId,
          sha256Hash: result.sha256Hash,
          source: result.source,
          filename: result.filename,
          exportTimestamp: convertSqliteTimestampToIso8601(
            result.exportTimestamp
          ),
          numCvrsImported: result.numCvrsImported,
          pollingPlaceIds: safeParseJson(result.pollingPlaceIds).unsafeUnwrap(),
          precinctIds: safeParseJson(result.precinctIds).unsafeUnwrap(),
          scannerIds: safeParseJson(result.scannerIds).unsafeUnwrap(),
          createdAt: convertSqliteTimestampToIso8601(result.createdAt),
        }).unsafeUnwrap()
      )
      .map<CastVoteRecordFileRecord>((parsedResult) => ({
        ...parsedResult,
        precinctIds: [...parsedResult.precinctIds].sort(),
        scannerIds: [...parsedResult.scannerIds].sort(),
      }));
  }

  private getTabulationFilterAsSql(
    election: Election,
    electionId: Id,
    filter: Admin.ReportingFilter
  ): [whereParts: string[], params: Bindable[]] {
    const whereParts = ['cvrs.election_id = ?'];
    const params: Bindable[] = [electionId];

    if (filter.ballotStyleGroupIds) {
      whereParts.push(
        `cvrs.ballot_style_group_id in ${asQueryPlaceholders(
          filter.ballotStyleGroupIds
        )}`
      );
      params.push(...filter.ballotStyleGroupIds);
    }

    if (filter.partyIds) {
      const primaryType = getPrimaryElectionType(election);
      assert(primaryType !== 'combined');

      const f = partyFilterSql({ primaryType, partyIds: filter.partyIds });
      whereParts.push(f.clause);
      params.push(...f.params);
    }

    if (filter.precinctIds) {
      whereParts.push(
        `cvrs.precinct_id in ${asQueryPlaceholders(filter.precinctIds)}`
      );
      params.push(...filter.precinctIds);
    }

    if (filter.votingMethods) {
      whereParts.push(
        `${this.getVotingMethodSqlExpr(electionId)} in ${asQueryPlaceholders(
          filter.votingMethods
        )}`
      );
      params.push(...filter.votingMethods);
    }

    if (filter.batchIds) {
      whereParts.push(
        `cvrs.batch_id in ${asQueryPlaceholders(filter.batchIds)}`
      );
      params.push(...filter.batchIds);
    }

    if (filter.scannerIds) {
      whereParts.push(
        `scanner_batches.scanner_id in ${asQueryPlaceholders(
          filter.scannerIds
        )}`
      );
      params.push(...filter.scannerIds);
    }

    if (filter.pollingPlaceIds) {
      whereParts.push(
        `scanner_batches.polling_place_id in ${asQueryPlaceholders(
          filter.pollingPlaceIds
        )}`
      );
      params.push(...filter.pollingPlaceIds);
    }

    if (filter.adjudicationFlags) {
      const flagToColumn: Record<Admin.CastVoteRecordAdjudicationFlag, string> =
        {
          isBlank: 'is_blank',
          hasOvervote: 'has_overvote',
          hasUndervote: 'has_undervote',
          hasWriteIn: 'has_write_in',
          hasMarginalMark: 'has_marginal_mark',
          hasCrossoverVote: 'has_crossover_vote',
        };
      whereParts.push(
        ...filter.adjudicationFlags.map(
          (flag) => `cvrs.${flagToColumn[flag]} = 1`
        )
      );
    }

    if (filter.reportingStatus) {
      const withheldCondition = this.getWithheldBallotsSqlCondition(electionId);
      whereParts.push(
        filter.reportingStatus === 'counted'
          ? `not ${withheldCondition}`
          : withheldCondition
      );
    }

    return [whereParts, params];
  }

  private convertSheetNumberToCard(
    cardType: 'bmd' | 'hmpb',
    sheetNumber: number | null
  ): Tabulation.Card {
    if (cardType === 'hmpb') {
      // @coverage-defer
      return { type: 'hmpb', sheetNumber: sheetNumber ?? 1 };
    }
    if (sheetNumber) return { type: 'bmd', sheetNumber };
    return { type: 'bmd' };
  }

  private applyAdjudicatedVotes({
    votesString,
    adjudicatedVotesString,
  }: {
    votesString: string;
    adjudicatedVotesString: string | null;
  }): Tabulation.Votes {
    const votes = JSON.parse(votesString) as Tabulation.Votes;
    if (!adjudicatedVotesString) return votes;

    const adjudicatedVotes = JSON.parse(
      adjudicatedVotesString
    ) as Tabulation.Votes;

    return { ...votes, ...adjudicatedVotes };
  }

  /**
   * Returns an iterator of cast vote records for tabulation purposes. Filters
   * the cast vote records by specified filters.
   */
  *getCastVoteRecords({
    electionId,
    election,
    filter,
    excludeWithheldBallots,
  }: {
    electionId: Id;
    election: Election;
    filter: Tabulation.Filter;
    excludeWithheldBallots: boolean;
  }): Generator<Tabulation.CastVoteRecord> {
    const [whereParts, params] = this.getTabulationFilterAsSql(
      election,
      electionId,
      filter
    );

    if (excludeWithheldBallots) {
      whereParts.push(`not ${this.getWithheldBallotsSqlCondition(electionId)}`);
    }

    for (const row of this.client.each(
      `
        select
          cvrs.ballot_style_group_id as ballotStyleGroupId,
          ballot_styles.party_id as partyId,
          cvrs.precinct_id as precinctId,
          ${this.getVotingMethodSqlExpr(electionId)} as votingMethod,
          cvrs.batch_id as batchId,
          scanner_batches.scanner_id as scannerId,
          scanner_batches.polling_place_id as pollingPlaceId,
          ${this.getReportingStatusSqlExpr(electionId)} as reportingStatus,
          cvrs.card_type as cardType,
          cvrs.sheet_number as sheetNumber,
          cvrs.votes as votes,
          cvrs.adjudicated_votes as adjudicatedVotes
        from cvrs
        inner join scanner_batches on
          cvrs.election_id = scanner_batches.election_id and
          cvrs.batch_id = scanner_batches.id
        inner join ballot_styles on
          cvrs.election_id = ballot_styles.election_id and
          cvrs.ballot_style_group_id = ballot_styles.group_id
        where ${whereParts.join(' and ')}
  `,
      ...params
    ) as Iterable<
      StoreCastVoteRecordAttributes & {
        cardType: 'bmd' | 'hmpb';
        sheetNumber: number | null;
        votes: string;
        adjudicatedVotes: string | null;
      }
    >) {
      const votes = this.applyAdjudicatedVotes({
        votesString: row.votes,
        adjudicatedVotesString: row.adjudicatedVotes,
      });
      const partyId = isCombinedBallotPrimary(election)
        ? inferPartyFromVotes(election, votes)
        : getTabulationPartyGroupId({ election, partyId: row.partyId });
      yield {
        ballotStyleGroupId: row.ballotStyleGroupId,
        partyId,
        votingMethod: row.votingMethod,
        batchId: row.batchId,
        scannerId: row.scannerId,
        pollingPlaceId: row.pollingPlaceId,
        precinctId: row.precinctId,
        reportingStatus: row.reportingStatus,
        card: this.convertSheetNumberToCard(row.cardType, row.sheetNumber),
        votes,
      };
    }
  }

  /**
   * Gets card tallies, filtered and grouped.
   */
  *getCardTallies({
    electionId,
    election,
    filter = {},
    groupBy = {},
  }: {
    electionId: Id;
    election: Election;
    filter?: Admin.ReportingFilter;
    groupBy?: Tabulation.GroupBy;
  }): Generator<Tabulation.GroupOf<CardTally>> {
    // In combined ballot primaries, we have to infer a CVR's party from its votes,
    // which we can't do via the db, so we divert and do the counting in JS.
    if (
      isCombinedBallotPrimary(election) &&
      (groupBy.groupByParty || filter.partyIds)
    ) {
      yield* this.getCombinedBallotPrimaryCardTallies({
        electionId,
        election,
        filter,
        groupBy,
      });
      return;
    }

    const [whereParts, params] = this.getTabulationFilterAsSql(
      election,
      electionId,
      filter
    );

    const selectParts: string[] = [];
    const groupByParts: string[] = [];
    const orderByParts: string[] = [];

    if (groupBy.groupByBallotStyle) {
      selectParts.push('cvrs.ballot_style_group_id as ballotStyleGroupId');
      groupByParts.push('cvrs.ballot_style_group_id');
    }

    if (groupBy.groupByParty) {
      selectParts.push('ballot_styles.party_id as partyId');
      groupByParts.push('ballot_styles.party_id');
    }

    if (groupBy.groupByBatch) {
      selectParts.push('cvrs.batch_id as batchId');
      groupByParts.push('cvrs.batch_id');
    }

    if (groupBy.groupByBatchDate) {
      selectParts.push(
        "date(scanner_batches.started_at, 'localtime') as batchDate"
      );
      groupByParts.push("date(scanner_batches.started_at, 'localtime')");
      orderByParts.push("date(scanner_batches.started_at, 'localtime') asc");
    }

    if (groupBy.groupByPollingPlace) {
      selectParts.push('scanner_batches.polling_place_id as pollingPlaceId');
      groupByParts.push('scanner_batches.polling_place_id');
    }

    if (groupBy.groupByPrecinct) {
      selectParts.push('cvrs.precinct_id as precinctId');
      groupByParts.push('cvrs.precinct_id');
    }

    if (groupBy.groupByScanner) {
      selectParts.push('scanner_batches.scanner_id as scannerId');
      groupByParts.push('scanner_batches.scanner_id');
    }

    if (groupBy.groupByVotingMethod) {
      selectParts.push(
        `${this.getVotingMethodSqlExpr(electionId)} as votingMethod`
      );
      groupByParts.push(this.getVotingMethodSqlExpr(electionId));
    }

    if (groupBy.groupByReportingStatus) {
      const reportingStatusExpr = this.getReportingStatusSqlExpr(electionId);
      selectParts.push(`${reportingStatusExpr} as reportingStatus`);
      groupByParts.push(reportingStatusExpr);
    }

    for (const row of this.client.each(
      `
          select
            ${selectParts.map((line) => `${line},`).join('\n')}
            cvrs.sheet_number as sheetNumber,
            cvrs.card_type as cardType,
            count(cvrs.id) as tally
          from cvrs
          inner join scanner_batches on
          cvrs.election_id = scanner_batches.election_id and
          cvrs.batch_id = scanner_batches.id
          inner join ballot_styles on
            cvrs.election_id = ballot_styles.election_id and
            cvrs.ballot_style_group_id = ballot_styles.group_id
          where ${whereParts.join(' and ')}
          group by
            ${groupByParts.map((line) => `${line},`).join('\n')}
            sheetNumber,
            cardType
          ${
            orderByParts.length > 0 ? `order by ${orderByParts.join(', ')}` : ''
          }
        `,
      ...params
    ) as Iterable<
      Partial<StoreCastVoteRecordAttributes> & {
        sheetNumber: number | null;
        cardType: 'bmd' | 'hmpb';
        tally: number;
      }
    >) {
      const groupSpecifier: Tabulation.GroupSpecifier = {
        ballotStyleGroupId: groupBy.groupByBallotStyle
          ? row.ballotStyleGroupId
          : undefined,
        partyId: groupBy.groupByParty
          ? getTabulationPartyGroupId({ election, partyId: row.partyId })
          : undefined,
        batchId: groupBy.groupByBatch ? row.batchId : undefined,
        batchDate: groupBy.groupByBatchDate ? row.batchDate : undefined,
        pollingPlaceId: groupBy.groupByPollingPlace
          ? row.pollingPlaceId
          : undefined,
        scannerId: groupBy.groupByScanner ? row.scannerId : undefined,
        precinctId: groupBy.groupByPrecinct ? row.precinctId : undefined,
        votingMethod: groupBy.groupByVotingMethod
          ? row.votingMethod
          : undefined,
        reportingStatus: groupBy.groupByReportingStatus
          ? row.reportingStatus
          : undefined,
      };

      yield {
        ...groupSpecifier,
        card: this.convertSheetNumberToCard(row.cardType, row.sheetNumber),
        tally: row.tally,
      };
    }
  }

  private *getCombinedBallotPrimaryCardTallies({
    electionId,
    election,
    filter,
    groupBy,
  }: {
    electionId: Id;
    election: Election;
    filter: Admin.ReportingFilter;
    groupBy: Tabulation.GroupBy;
  }): Generator<Tabulation.GroupOf<CardTally>> {
    assert(groupBy.groupByParty || filter.partyIds);
    const batchDatesByBatchId = groupBy.groupByBatchDate
      ? new Map(
          (
            this.client.all(
              `
                select id, date(started_at, 'localtime') as batchDate
                from scanner_batches
                where election_id = ?
              `,
              electionId
            ) as Array<{ id: string; batchDate: string }>
          ).map((row) => [row.id, row.batchDate])
        )
      : undefined;

    const aggregator = new Map<string, Tabulation.GroupOf<CardTally>>();

    // Don't pass partyIds filter to getCastVoteRecords (since that would try to
    // filter on ballot_style.party_id)
    const { partyIds, ...restFilter } = filter;

    for (const cvr of this.getCastVoteRecords({
      electionId,
      election,
      filter: restFilter,
      excludeWithheldBallots: false,
    })) {
      if (partyIds && !partyIds.some((id) => deepEqual(id, cvr.partyId))) {
        continue;
      }
      const groupSpecifier: Tabulation.GroupSpecifier = {
        ballotStyleGroupId: groupBy.groupByBallotStyle
          ? cvr.ballotStyleGroupId
          : undefined,
        partyId: groupBy.groupByParty ? cvr.partyId : undefined,
        batchId: groupBy.groupByBatch ? cvr.batchId : undefined,
        batchDate: groupBy.groupByBatchDate
          ? assertDefined(assertDefined(batchDatesByBatchId).get(cvr.batchId))
          : undefined,
        pollingPlaceId: groupBy.groupByPollingPlace
          ? cvr.pollingPlaceId
          : undefined,
        scannerId: groupBy.groupByScanner ? cvr.scannerId : undefined,
        precinctId: groupBy.groupByPrecinct ? cvr.precinctId : undefined,
        votingMethod: groupBy.groupByVotingMethod
          ? cvr.votingMethod
          : undefined,
        reportingStatus: groupBy.groupByReportingStatus
          ? cvr.reportingStatus
          : undefined,
      };
      const key = JSON.stringify({ ...groupSpecifier, card: cvr.card });
      const existing = aggregator.get(key);
      if (existing) {
        existing.tally += 1;
      } else {
        aggregator.set(key, {
          ...groupSpecifier,
          card: cvr.card,
          tally: 1,
        });
      }
    }

    yield* aggregator.values();
  }

  /**
   * Deletes a single CVR file (import) for an election.
   *
   * Deletes:
   *   - CVRs that are linked to only this file.
   *   - Write-in records linked to the deleted CVRs.
   *   - Write-in candidate records left without write-ins.
   *   - Ballot image files for the deleted CVRs.
   *   - Empty scanner batches previously attached to the deleted CVRs.
   *
   * Preserves:
   *   — CVRs that have links to other files (links to this file are deleted).
   *   - All other data associated with the preserved CVRs from this file.
   *
   * Returns metadata about the deleted file, or `undefined` if not found.
   */
  deleteCvrFile(p: {
    electionId: Id;
    fileId: Id;
  }): Optional<DeleteCvrFileResult> {
    let deletedCvrs: Array<{ id: Id }> = [];
    let deletedFile: Optional<DeleteCvrFileResult>;

    const matchingFile = this.client.one(
      `
        select
          filename,
          batch_ids as batchIds
        from cvr_files
        where
          id = ?
          and election_id = ?
      `,
      p.fileId,
      p.electionId
    ) as { filename: string; batchIds: string } | undefined;

    if (!matchingFile) return undefined;

    this.client.transaction(() => {
      deletedCvrs = this.client.all(
        `
          delete from cvrs where id in (
            select cvr_id from cvr_file_entries
            where
              cvr_file_id = ?
              and not exists (
                select 1 from cvr_file_entries other
                where
                  other.cvr_id = cvr_file_entries.cvr_id
                  and other.cvr_file_id != ?
              )
          )
          returning id
        `,
        p.fileId,
        p.fileId
      ) as Array<{ id: Id }>;

      this.client.run(`delete from cvr_files where id = ?`, p.fileId);

      if (!this.getSystemSettings(p.electionId).areWriteInCandidatesQualified) {
        this.deleteAllWriteInCandidatesNotReferenced();
      }

      const linkedBatchIds = JSON.parse(matchingFile.batchIds) as string[];
      const placeholders = linkedBatchIds.map(() => '?').join(', ');
      const deletedBatches = this.client.all(
        `
          delete from scanner_batches
          where
            election_id = ?
            and id in (${placeholders})
            and not exists (
              select 1 from cvrs
              where
                cvrs.batch_id = scanner_batches.id
                and cvrs.election_id = scanner_batches.election_id
            )
          returning id
        `,
        p.electionId,
        ...linkedBatchIds
      ) as Array<{ id: Id }>;

      deletedFile = {
        filename: matchingFile.filename,
        batchIds: deletedBatches.map((batch) => batch.id),
      };
    });

    // [TODO] This is a non-trivial cost for large CVR imports and failing here
    // leaves ballot images stranded on disk - maybe worth moving to scheduled
    // cleanup passes instead.
    const electionDefinitionId = this.getElectionDefinitionId(p.electionId);
    for (const { id } of deletedCvrs) {
      for (const side of ['front', 'back'] as const) {
        rmSync(this.getBallotImageFilePath(electionDefinitionId, id, side), {
          force: true,
        });
      }
    }

    return deletedFile;
  }

  /**
   * Deletes all CVR files for an election.
   */
  deleteCastVoteRecordFiles(electionId: Id): void {
    this.client.transaction(() => {
      this.client.run(
        `
          delete from cvr_file_entries
          where cvr_file_id in (
            select id from cvr_files where election_id = ?
          )
        `,
        electionId
      );
      this.client.run(
        `
          delete from cvr_files
          where election_id = ?
        `,
        electionId
      );
      this.client.run(
        `
          delete from cvrs
          where not exists (
            select 1 from cvr_file_entries where cvr_id = cvrs.id
          )
        `
      );
      if (!this.getSystemSettings(electionId).areWriteInCandidatesQualified) {
        this.client.run(
          `
            delete from write_in_candidates
            where election_id = ?
          `,
          electionId
        );
      }
      this.deleteEmptyScannerBatches(electionId);
    });

    const electionDefinitionId = this.getElectionDefinitionId(electionId);
    rmSync(join(this.ballotImagesPath, electionDefinitionId), {
      recursive: true,
      force: true,
    });
  }

  getElectionDefinitionId(electionId: Id): Id {
    const res = this.client.one(
      `select election_data ->> 'id' as id from elections where id = ?`,
      electionId
    ) as { id: Id };

    return res.id;
  }

  getWriteInCandidates({
    electionId,
    contestIds,
  }: {
    electionId: Id;
    contestIds?: ContestId[];
  }): WriteInCandidateRecord[] {
    const whereParts: string[] = ['election_id = ?'];
    const params: Bindable[] = [electionId];

    if (contestIds) {
      if (contestIds.length === 0) {
        return [];
      }
      whereParts.push(
        `contest_id IN (${contestIds.map(() => '?').join(', ')})`
      );
      params.push(...contestIds);
    }

    const rows = this.client.all(
      `
        select
          id,
          contest_id as contestId,
          name as name
        from write_in_candidates
        where ${whereParts.join(' and ')}
      `,
      ...params
    ) as Array<{
      id: Id;
      contestId: ContestId;
      name: string;
    }>;

    return rows.map((row) => ({
      electionId,
      ...row,
    }));
  }

  getQualifiedWriteInCandidates({
    electionId,
  }: {
    electionId: Id;
  }): QualifiedWriteInCandidateRecord[] {
    const rows = this.client.all(
      `
        select
          wc.id,
          wc.contest_id as contestId,
          wc.name as name,
          (case when count(wi.id) > 0 then 1 else 0 end) as hasAdjudicatedVotes
        from write_in_candidates wc
        left join write_ins wi on wi.write_in_candidate_id = wc.id
        where wc.election_id = ?
        group by wc.id
      `,
      electionId
    ) as Array<{
      id: Id;
      contestId: ContestId;
      name: string;
      hasAdjudicatedVotes: number;
    }>;

    return rows.map((row) => ({
      electionId,
      id: row.id,
      contestId: row.contestId,
      name: row.name,
      hasAdjudicatedVotes: row.hasAdjudicatedVotes === 1,
    }));
  }

  addWriteInCandidate({
    electionId,
    contestId,
    name,
  }: Omit<WriteInCandidateRecord, 'id'>): WriteInCandidateRecord {
    const id = uuid();

    this.client.run(
      `
        insert into write_in_candidates
          (id, election_id, contest_id, name)
        values
          (?, ?, ?, ?)
      `,
      id,
      electionId,
      contestId,
      name
    );

    return {
      id,
      electionId,
      contestId,
      name,
    };
  }

  deleteWriteInCandidateIfNotReferenced(id: Id): void {
    const adjudicatedWriteIn = this.client.one(
      `
        select id from write_ins
        where write_in_candidate_id = ?
      `,
      id
    ) as { id: Id } | undefined;

    const manualResultId = this.client.one(
      `
        select manual_result_id from manual_result_write_in_candidate_references
        where write_in_candidate_id = ?
      `,
      id
    ) as { id: Id } | undefined;

    if (!adjudicatedWriteIn && !manualResultId) {
      this.client.run(
        `
          delete from write_in_candidates
          where id = ?
        `,
        id
      );
    }
  }

  /**
   * Deletes a qualified write-in candidate and reverts any write-in records
   * that were adjudicated for that candidate back to pending status.
   * Returns the number of affected ballots.
   */
  deleteQualifiedWriteInCandidate(id: Id): number {
    // Find affected write-in records and their CVR/contest pairs
    const affectedWriteIns = this.client.all(
      `
        select distinct cvr_id as cvrId, contest_id as contestId
        from write_ins
        where write_in_candidate_id = ?`,
      id
    ) as Array<{ cvrId: Id; contestId: string }>;

    // Delete the candidate — which resets the write-in record's
    // write_in_candidate_id back to pending automatically
    this.client.run(`delete from write_in_candidates where id = ?`, id);

    // For each affected CVR, clear adjudicated votes for the contest and
    // mark the CVR as not adjudicated
    const affectedCvrIds = new Set<Id>();
    for (const { cvrId, contestId } of affectedWriteIns) {
      affectedCvrIds.add(cvrId);

      // Reset all write-ins in this CVR-contest to pending
      this.client.run(
        `
          update write_ins
          set
            write_in_candidate_id = null,
            official_candidate_id = null,
            is_invalid = 0
          where cvr_id = ? and contest_id = ?
        `,
        cvrId,
        contestId
      );

      const row = this.client.one(
        `select adjudicated_votes from cvrs where id = ?`,
        cvrId
      ) as { adjudicated_votes: string | null };
      assert(
        row.adjudicated_votes !== null,
        'CVR must have adjudicated votes if a write-in was adjudicated for a candidate'
      );
      const adjudicatedVotes = JSON.parse(row.adjudicated_votes) as Record<
        string,
        unknown
      >;
      delete adjudicatedVotes[contestId];
      const hasRemainingVotes = Object.keys(adjudicatedVotes).length > 0;
      this.client.run(
        `update cvrs set adjudicated_votes = ?, is_adjudicated = 0 where id = ?`,
        hasRemainingVotes ? JSON.stringify(adjudicatedVotes) : null,
        cvrId
      );
    }

    return affectedCvrIds.size;
  }

  /**
   * Applies a batch of changes to qualified write-in candidates within a
   * single transaction. Returns the total number of ballots affected by
   * deletions (marked for re-adjudication).
   */
  updateQualifiedWriteInCandidates({
    electionId,
    newCandidates,
    deletedCandidateIds,
  }: {
    electionId: Id;
    newCandidates: Array<{ contestId: ContestId; name: string }>;
    deletedCandidateIds: Id[];
  }): { affectedBallotCount: number } {
    return this.withTransaction(() => {
      let affectedBallotCount = 0;

      for (const id of deletedCandidateIds) {
        affectedBallotCount += this.deleteQualifiedWriteInCandidate(id);
      }

      for (const candidate of newCandidates) {
        this.addWriteInCandidate({
          electionId,
          contestId: candidate.contestId,
          name: candidate.name,
        });
      }

      return { affectedBallotCount };
    });
  }

  deleteAllWriteInCandidatesNotReferenced(): void {
    this.client.run(
      `
      delete from write_in_candidates
      where
        id not in (
          select distinct write_in_candidate_id
          from write_ins
          where write_in_candidate_id is not null
        ) and
        id not in (
          select distinct write_in_candidate_id
          from manual_result_write_in_candidate_references
        )
      `
    );
  }

  /**
   * Builds a SQL WHERE clause for CVRs that need adjudication based on
   * the election's system settings and the CVR's adjudication flags.
   */
  private getAdjudicationQueueFilter(electionId: Id, tableAlias = 'c'): string {
    const { adminAdjudicationReasons } = this.getSystemSettings(electionId);
    // Write-ins and crossover votes always need adjudication
    const conditions: string[] = [
      `${tableAlias}.has_write_in = 1`,
      `${tableAlias}.has_crossover_vote = 1`,
    ];
    if (adminAdjudicationReasons.includes(AdjudicationReason.Overvote)) {
      conditions.push(`${tableAlias}.has_overvote = 1`);
    }
    if (adminAdjudicationReasons.includes(AdjudicationReason.Undervote)) {
      conditions.push(`${tableAlias}.has_undervote = 1`);
    }
    if (adminAdjudicationReasons.includes(AdjudicationReason.MarginalMark)) {
      conditions.push(`${tableAlias}.has_marginal_mark = 1`);
    }
    if (adminAdjudicationReasons.includes(AdjudicationReason.BlankBallot)) {
      conditions.push(`${tableAlias}.is_blank = 1`);
    }
    return conditions.join(' or ');
  }

  getBallotAdjudicationQueue({
    electionId,
    escalatedOnly,
  }: {
    electionId: Id;
    escalatedOnly?: boolean;
  }): Id[] {
    this.assertElectionExists(electionId);
    debug('querying database for ballot adjudication cvr queue');
    const filter = this.getAdjudicationQueueFilter(electionId);
    const escalatedCondition = escalatedOnly
      ? 'and c.is_escalated = 1 and c.is_adjudicated = 0'
      : '';
    const rows = this.client.all(
      `
        select c.id as cvr_id
        from cvrs c
        where c.election_id = ? and (${filter})
          ${escalatedCondition}
        order by ${adjudicationSortKeyExprs('c').join(', ')}
      `,
      electionId
    ) as Array<{ cvr_id: Id }>;
    debug('queried ballot adjudication queue');
    return rows.map((r) => r.cvr_id);
  }

  escalateCvrBallot({
    electionId,
    cvrId,
  }: {
    electionId: Id;
    cvrId: Id;
  }): void {
    this.client.run(
      'update cvrs set is_escalated = 1 where id = ? and election_id = ?',
      cvrId,
      electionId
    );
  }

  getBallotAdjudicationQueueMetadata({
    electionId,
  }: {
    electionId: Id;
  }): BallotAdjudicationQueueMetadata {
    this.assertElectionExists(electionId);
    debug('querying database for ballot adjudication queue metadata');
    const filter = this.getAdjudicationQueueFilter(electionId);

    const row = this.client.one(
      `
        select
          count(*) as totalTally,
          count(case when c.is_adjudicated = 0 then 1 end) as pendingTally,
          count(
            case when c.is_escalated = 1 and c.is_adjudicated = 0 then 1 end
          ) as escalatedPendingTally
        from cvrs c
        where c.election_id = ? and (${filter})
      `,
      electionId
    ) as {
      totalTally: number;
      pendingTally: number;
      escalatedPendingTally: number;
    };

    debug('queried ballot adjudication queue metadata');
    return row;
  }

  getBallotAdjudicationData({
    electionId,
    cvrId,
  }: {
    electionId: Id;
    cvrId: Id;
  }): BallotAdjudicationData {
    const electionRecord = assertDefined(this.getElection(electionId));
    const { election } = electionRecord.electionDefinition;
    debug(
      'querying database for ballot adjudication data for cvr id %s',
      cvrId
    );

    const cvrInfo = this.getCastVoteRecordVoteInfo({ electionId, cvrId });
    const { votes, markScores, ballotStyleGroupId } = cvrInfo;

    const cvrRow = this.client.one(
      `
      select
        is_blank as isBlank,
        has_crossover_vote as hasCrossoverVote,
        is_adjudicated as isResolved,
        is_escalated as isEscalated
      from cvrs
      where id = ?
      `,
      cvrId
    ) as {
      isBlank: SqliteBool;
      hasCrossoverVote: SqliteBool;
      isResolved: SqliteBool;
      isEscalated: SqliteBool;
    };
    const isResolved = fromSqliteBool(cvrRow.isResolved);
    const isEscalated = fromSqliteBool(cvrRow.isEscalated);
    const cvrTag: CvrTag = {
      isBlankBallot: fromSqliteBool(cvrRow.isBlank),
      hasCrossoverVote: fromSqliteBool(cvrRow.hasCrossoverVote),
    };

    const adjudicatedVotes = this.getAdjudicatedVotes({ cvrId });

    const writeInRecords = this.getWriteInRecords({
      electionId,
      castVoteRecordId: cvrId,
    });

    const { markThresholds, adminAdjudicationReasons } =
      this.getSystemSettings(electionId);
    const ballotStyleGroup = assertDefined(
      getBallotStyleGroup({
        election,
        ballotStyleGroupId,
      })
    );

    const candidateOrderings = this.getCandidateOrderings({
      ballotStyleGroupId: ballotStyleGroup.id,
      electionId,
    });

    const writeInsByKey = new Map(
      writeInRecords.map((r) => [`${r.contestId}:${r.optionId}`, r])
    );

    const writeInCandidateNameById = new Map(
      this.getWriteInCandidates({ electionId }).map((c) => [c.id, c.name])
    );

    const cvrContestIds = new Set(Object.keys(votes));
    const ballotStyleContests = getContests({
      ballotStyle: ballotStyleGroup,
      election,
    }).filter((contest) => cvrContestIds.has(contest.id));

    const contests: ContestAdjudicationData[] = [];
    const adjudicatedContests: AdjudicatedCvrContest[] = [];
    for (const contest of ballotStyleContests) {
      const contestOptions = [
        ...uniqueContestOptions(contest, candidateOrderings),
      ];
      const contestVotes = assertDefined(votes[contest.id]);
      const contestMarkScores = markScores?.[contest.id];

      const options: ContestOptionAdjudicationData[] = contestOptions.map(
        (option) => {
          const score = contestMarkScores?.[option.id];
          return {
            definition: option,
            scannedVote: contestVotes.includes(option.id),
            hasMarginalMark:
              score !== undefined &&
              score >= markThresholds.marginal &&
              score < markThresholds.definite,
            writeInRecord: writeInsByKey.get(`${contest.id}:${option.id}`),
          };
        }
      );

      contests.push({
        contestId: contest.id,
        tag: deriveCvrContestTag({
          contest,
          votes: contestVotes,
          writeInRecords,
          markScores: contestMarkScores,
          markThresholds,
          adminAdjudicationReasons,
        }),
        options,
      });

      const contestAdjudicatedVotes = adjudicatedVotes?.[contest.id];
      if (contestAdjudicatedVotes !== undefined) {
        adjudicatedContests.push({
          contestId: contest.id,
          adjudicatedContestOptionById: Object.fromEntries(
            contestOptions.map((option) => [
              option.id,
              buildAdjudicatedContestOption({
                isWriteIn: option.type === 'candidate' && option.isWriteIn,
                hasVote: contestAdjudicatedVotes.includes(option.id),
                writeInRecord: writeInsByKey.get(`${contest.id}:${option.id}`),
                writeInCandidateNameById,
              }),
            ])
          ),
        });
      }
    }

    debug('queried ballot adjudication data for cvr id %s', cvrId);
    return {
      cvrId,
      isResolved,
      isEscalated,
      tag: cvrTag,
      contests,
      adjudicatedContests,
    };
  }

  getNextCvrIdForBallotAdjudication({
    electionId,
    machineId,
    afterCvrId,
    escalatedBallotFilter,
  }: {
    electionId: Id;
    machineId: string;
    afterCvrId?: Id;
    escalatedBallotFilter?: EscalatedBallotFilter;
  }): Optional<Id> {
    this.assertElectionExists(electionId);
    const filter = this.getAdjudicationQueueFilter(electionId);
    const escalatedCondition = escalatedBallotConditionSql(
      escalatedBallotFilter,
      'c'
    );
    const sortKeys = adjudicationSortKeyExprs('c');
    const sortKeyList = sortKeys.join(', ');

    // When paging past `afterCvrId`, order ballots after it first (in
    // canonical queue order), then wrap to those at or before it — so a single
    // query returns the next ballot to adjudicate, wrapping around the end of
    // the queue back to any earlier still-unresolved ballots. Returns
    // undefined only when no ballot is eligible at all.
    const wrapOrder = afterCvrId
      ? `case when (${sortKeyList}) > (
            select ${adjudicationSortKeyExprs('cc').join(', ')}
            from cvrs cc where cc.id = ?
          ) then 0 else 1 end,`
      : '';

    const params: string[] = [machineId, electionId];
    if (afterCvrId) params.push(afterCvrId);

    const row = this.client.one(
      `
        select c.id as cvr_id
        from cvrs c
        left join machine_ballot_adjudication_assignments mba
          on mba.cvr_id = c.id
          and (mba.status = 'completed' or mba.machine_id != ?)
        where c.election_id = ?
          and (${filter})
          and c.is_adjudicated = 0
          and mba.cvr_id is null
          ${escalatedCondition}
        order by ${wrapOrder} ${sortKeyList}
        limit 1
      `,
      ...params
    ) as { cvr_id: Id } | undefined;

    return row?.cvr_id;
  }

  /**
   * Gets write-ins specifically for tabulation, filtered and
   * grouped by cast vote record attributes.
   */
  *getWriteInsForTallies({
    election,
    electionId,
    filter = {},
    groupBy = {},
    excludeWithheldBallots,
  }: {
    election: Election;
    electionId: Id;
    filter?: Tabulation.Filter;
    groupBy?: Tabulation.GroupBy;
    excludeWithheldBallots: boolean;
  }): Generator<Tabulation.GroupOf<WriteInForTally>> {
    const [whereParts, params] = this.getTabulationFilterAsSql(
      election,
      electionId,
      filter
    );

    if (excludeWithheldBallots) {
      whereParts.push(`not ${this.getWithheldBallotsSqlCondition(electionId)}`);
    }

    const selectParts: string[] = [];

    if (groupBy.groupByBallotStyle) {
      selectParts.push('cvrs.ballot_style_group_id as ballotStyleGroupId');
    }

    if (groupBy.groupByParty && !isCombinedBallotPrimary(election)) {
      selectParts.push('ballot_styles.party_id as partyId');
    }

    if (groupBy.groupByBatch) {
      selectParts.push('cvrs.batch_id as batchId');
    }

    if (groupBy.groupByPrecinct) {
      selectParts.push('cvrs.precinct_id as precinctId');
    }

    if (groupBy.groupByScanner) {
      selectParts.push('scanner_batches.scanner_id as scannerId');
    }

    if (groupBy.groupByPollingPlace) {
      selectParts.push('scanner_batches.polling_place_id as pollingPlaceId');
    }

    if (groupBy.groupByVotingMethod) {
      selectParts.push(
        `${this.getVotingMethodSqlExpr(electionId)} as votingMethod`
      );
    }

    const officialCandidateNameLookup =
      getOfficialCandidateNameLookup(election);

    for (const row of this.client.each(
      `
          select
            ${selectParts.map((line) => `${line},`).join('\n')}
            cvrs.votes as votes,
            cvrs.adjudicated_votes as adjudicatedVotes,
            write_ins.contest_id as contestId,
            write_ins.cvr_id as cvrId,
            write_ins.official_candidate_id as officialCandidateId,
            write_ins.write_in_candidate_id as writeInCandidateId,
            write_in_candidates.name as candidateName,
            write_ins.is_invalid as isInvalid,
            write_ins.is_unmarked as isUnmarked
          from write_ins
          inner join
            cvrs on write_ins.cvr_id = cvrs.id
          inner join scanner_batches on
          cvrs.election_id = scanner_batches.election_id and
          cvrs.batch_id = scanner_batches.id
          inner join ballot_styles on
              cvrs.election_id = ballot_styles.election_id and
              cvrs.ballot_style_group_id = ballot_styles.group_id
          left join
            write_in_candidates on write_in_candidates.id = write_ins.write_in_candidate_id
          where ${whereParts.join(' and ')}
          order by write_ins.id
        `,
      ...params
    ) as Iterable<
      Omit<WriteInForTally, 'votes'> &
        Partial<StoreCastVoteRecordAttributes> & {
          votes: string;
          adjudicatedVotes: string | null;
        }
    >) {
      const votes = this.applyAdjudicatedVotes({
        votesString: row.votes,
        adjudicatedVotesString: row.adjudicatedVotes,
      });
      const groupSpecifier: Tabulation.GroupSpecifier = {
        ballotStyleGroupId: groupBy.groupByBallotStyle
          ? row.ballotStyleGroupId
          : undefined,
        partyId: groupBy.groupByParty
          ? isCombinedBallotPrimary(election)
            ? inferPartyFromVotes(election, votes)
            : getTabulationPartyGroupId({ election, partyId: row.partyId })
          : undefined,
        batchId: groupBy.groupByBatch ? row.batchId : undefined,
        scannerId: groupBy.groupByScanner ? row.scannerId : undefined,
        pollingPlaceId: groupBy.groupByPollingPlace
          ? row.pollingPlaceId
          : undefined,
        precinctId: groupBy.groupByPrecinct ? row.precinctId : undefined,
        votingMethod: groupBy.groupByVotingMethod
          ? row.votingMethod
          : undefined,
      };

      const candidateName = row.officialCandidateId
        ? officialCandidateNameLookup.get(
            row.contestId,
            row.officialCandidateId
          )
        : row.candidateName;

      yield {
        ...groupSpecifier,
        contestId: row.contestId,
        cvrId: row.cvrId,
        votes,
        isInvalid: row.isInvalid,
        isUnmarked: row.isUnmarked,
        officialCandidateId: row.officialCandidateId,
        writeInCandidateId: row.writeInCandidateId,
        candidateName,
      };
    }
  }

  /**
   * Gets write-in records filtered by the given options.
   */
  getWriteInRecords({
    electionId,
    contestId,
    castVoteRecordId,
    writeInId,
  }: {
    electionId: Id;
    contestId?: ContestId;
    castVoteRecordId?: Id;
    writeInId?: Id;
  }): WriteInRecord[] {
    debug('querying database for write-in records');
    this.assertElectionExists(electionId);

    const whereParts: string[] = ['write_ins.election_id = ?'];
    const params: Bindable[] = [electionId];

    if (contestId) {
      whereParts.push('write_ins.contest_id = ?');
      params.push(contestId);
    }

    if (castVoteRecordId) {
      whereParts.push('write_ins.cvr_id = ?');
      params.push(castVoteRecordId);
    }

    if (writeInId) {
      whereParts.push('write_ins.id = ?');
      params.push(writeInId);
    }

    const writeInRows = this.client.all(
      `
        select distinct
          write_ins.id as id,
          write_ins.cvr_id as castVoteRecordId,
          write_ins.contest_id as contestId,
          write_ins.option_id as optionId,
          write_ins.official_candidate_id as officialCandidateId,
          write_ins.write_in_candidate_id as writeInCandidateId,
          write_ins.is_invalid as isInvalid,
          write_ins.is_unmarked as isUnmarked,
          write_ins.is_undetected as isUndetected,
          write_ins.machine_marked_text as machineMarkedText
        from write_ins
        where
          ${whereParts.join(' and ')}
        order by
          write_ins.cvr_id,
          write_ins.option_id
      `,
      ...params
    ) as Array<{
      id: Id;
      castVoteRecordId: Id;
      contestId: ContestId;
      optionId: ContestOptionId;
      isInvalid: SqliteBool;
      isUnmarked: SqliteBool;
      isUndetected: SqliteBool;
      machineMarkedText?: string;
      officialCandidateId: string | null;
      writeInCandidateId: Id | null;
    }>;
    debug('queried database for write-in records');

    return writeInRows.map((row) => {
      if (row.officialCandidateId) {
        return typedAs<WriteInRecordAdjudicatedOfficialCandidate>({
          id: row.id,
          electionId,
          cvrId: row.castVoteRecordId,
          contestId: row.contestId,
          optionId: row.optionId,
          status: 'adjudicated',
          adjudicationType: 'official-candidate',
          candidateId: row.officialCandidateId,
          isUnmarked: fromSqliteBool(row.isUnmarked),
          isUndetected: fromSqliteBool(row.isUndetected),
          machineMarkedText: row.machineMarkedText,
        });
      }

      if (row.writeInCandidateId) {
        return typedAs<WriteInRecordAdjudicatedWriteInCandidate>({
          id: row.id,
          electionId,
          cvrId: row.castVoteRecordId,
          contestId: row.contestId,
          optionId: row.optionId,
          status: 'adjudicated',
          adjudicationType: 'write-in-candidate',
          candidateId: row.writeInCandidateId,
          isUnmarked: fromSqliteBool(row.isUnmarked),
          isUndetected: fromSqliteBool(row.isUndetected),
          machineMarkedText: row.machineMarkedText,
        });
      }

      if (row.isInvalid) {
        return typedAs<WriteInRecordAdjudicatedInvalid>({
          id: row.id,
          electionId,
          cvrId: row.castVoteRecordId,
          contestId: row.contestId,
          optionId: row.optionId,
          status: 'adjudicated',
          adjudicationType: 'invalid',
          isUnmarked: fromSqliteBool(row.isUnmarked),
          isUndetected: fromSqliteBool(row.isUndetected),
          machineMarkedText: row.machineMarkedText,
        });
      }

      return typedAs<WriteInRecordPending>({
        id: row.id,
        electionId,
        cvrId: row.castVoteRecordId,
        contestId: row.contestId,
        optionId: row.optionId,
        status: 'pending',
        isUnmarked: fromSqliteBool(row.isUnmarked),
        isUndetected: fromSqliteBool(row.isUndetected),
        machineMarkedText: row.machineMarkedText,
      });
    });
  }

  deleteUndetectedWriteInRecord({
    electionId,
    id,
  }: {
    electionId: Id;
    id: Id;
  }): void {
    this.client.run(
      `
        delete from write_ins
        where
          election_id = ? and
          id = ? and
          is_undetected = true
      `,
      electionId,
      id
    );
  }

  getCastVoteRecordVoteInfo({
    electionId,
    cvrId,
  }: {
    electionId: Id;
    cvrId: Id;
  }): CastVoteRecordVoteInfo {
    const row = this.client.one(
      `
        select
          id,
          election_id as electionId,
          ballot_style_group_id as ballotStyleGroupId,
          votes,
          mark_scores as markScores
        from cvrs
        where
          election_id = ? and
          id = ?
      `,
      electionId,
      cvrId
    ) as {
      id: Id;
      electionId: Id;
      ballotStyleGroupId: BallotStyleGroupId;
      votes: string;
      markScores: string | null;
    };

    assert(row !== undefined, `CVR ${cvrId} not found`);

    return {
      id: row.id,
      electionId: row.electionId,
      ballotStyleGroupId: row.ballotStyleGroupId,
      votes: JSON.parse(row.votes),
      markScores: row.markScores ? JSON.parse(row.markScores) : null,
    };
  }

  setContestAdjudicatedVotes({
    cvrId,
    contestId,
    votes,
  }: {
    cvrId: Id;
    contestId: ContestId;
    votes: ContestOptionId[];
  }): void {
    const row = this.client.one(
      `select adjudicated_votes from cvrs where id = ?`,
      cvrId
    ) as { adjudicated_votes: string | null };

    const adjudicatedVotes: Tabulation.Votes = row.adjudicated_votes
      ? JSON.parse(row.adjudicated_votes)
      : {};
    adjudicatedVotes[contestId] = votes;

    this.client.run(
      `update cvrs set adjudicated_votes = ? where id = ?`,
      JSON.stringify(adjudicatedVotes),
      cvrId
    );
  }

  getAdjudicatedVotes({ cvrId }: { cvrId: Id }): Tabulation.Votes | undefined {
    const row = this.client.one(
      `select adjudicated_votes from cvrs where id = ?`,
      cvrId
    ) as { adjudicated_votes: string | null };

    if (!row.adjudicated_votes) return undefined;
    return JSON.parse(row.adjudicated_votes);
  }

  setWriteInRecordOfficialCandidate({
    writeInId,
    candidateId,
  }: WriteInAdjudicationActionOfficialCandidate): void {
    this.client.run(
      `
        update write_ins
        set
          is_invalid = 0,
          official_candidate_id = ?,
          write_in_candidate_id = null
        where id = ?
      `,
      candidateId,
      writeInId
    );
  }

  setWriteInRecordUnofficialCandidate({
    writeInId,
    candidateId,
  }: WriteInAdjudicationActionWriteInCandidate): void {
    this.client.run(
      `
        update write_ins
        set
          is_invalid = 0,
          official_candidate_id = null,
          write_in_candidate_id = ?
        where id = ?
      `,
      candidateId,
      writeInId
    );
  }

  setWriteInRecordInvalid({
    writeInId,
  }: WriteInAdjudicationActionInvalid): void {
    this.client.run(
      `
        update write_ins
        set
          is_invalid = 1,
          official_candidate_id = null,
          write_in_candidate_id = null
        where id = ?
      `,
      writeInId
    );
  }

  deleteAllManualResults({ electionId }: { electionId: Id }): void {
    this.client.run(
      `delete from manual_results where election_id = ?`,
      electionId
    );

    // removing manual results may have left unofficial write-in candidates
    // without any references, so we delete them
    this.deleteAllWriteInCandidatesNotReferenced();
  }

  deleteManualResults({
    electionId,
    precinctId,
    ballotStyleGroupId,
    votingMethod,
  }: { electionId: Id } & ManualResultsIdentifier): void {
    this.client.run(
      `
        delete from manual_results
        where
          election_id = ? and
          precinct_id = ? and
          ballot_style_group_id = ? and
          voting_method = ?`,
      electionId,
      precinctId,
      ballotStyleGroupId,
      votingMethod
    );

    // removing manual results may have left unofficial write-in candidates
    // without any references, so we delete them
    this.deleteAllWriteInCandidatesNotReferenced();
  }

  setManualResults({
    electionId,
    precinctId,
    ballotStyleGroupId,
    votingMethod,
    manualResults,
  }: ManualResultsIdentifier & {
    electionId: Id;
    manualResults: Tabulation.ManualElectionResults;
  }): void {
    const {
      electionDefinition: { election },
    } = assertDefined(this.getElection(electionId));
    assert(!isCombinedBallotPrimary(election));

    const { ballotCount } = manualResults;
    const serializedContestResults = JSON.stringify(
      manualResults.contestResults
    );

    const { id: manualResultsRecordId } = this.client.one(
      `
        insert into manual_results (
          election_id,
          precinct_id,
          ballot_style_group_id,
          voting_method,
          ballot_count,
          contest_results
        ) values
          (?, ?, ?, ?, ?, ?)
        on conflict
          (election_id, precinct_id, ballot_style_group_id, voting_method)
        do update set
          ballot_count = excluded.ballot_count,
          contest_results = excluded.contest_results
        returning (id)
      `,
      electionId,
      precinctId,
      ballotStyleGroupId,
      votingMethod,
      ballotCount,
      serializedContestResults
    ) as { id: Id };

    // delete any previous write-in candidate references
    this.client.run(
      `
        delete from manual_result_write_in_candidate_references
        where manual_result_id = ?
      `,
      manualResultsRecordId
    );

    // check for the current write-in candidate references
    const writeInCandidateIds: Id[] = [];
    for (const contesResults of Object.values(manualResults.contestResults)) {
      assert(contesResults);
      if (contesResults.contestType === 'candidate') {
        for (const candidateTally of Object.values(contesResults.tallies)) {
          if (candidateTally.isWriteIn) {
            writeInCandidateIds.push(candidateTally.id);
          }
        }
      }
    }

    if (writeInCandidateIds.length > 0) {
      // insert new write-in candidate references
      const statement: Statement<
        [typeof manualResultsRecordId, (typeof writeInCandidateIds)[number]]
      > = this.client.prepare(`
        insert into manual_result_write_in_candidate_references (
          manual_result_id,
          write_in_candidate_id
        ) values (?, ?)`);

      for (const writeInCandidateId of writeInCandidateIds) {
        this.client.run(statement, manualResultsRecordId, writeInCandidateId);
      }
    }

    // delete write-in candidates that may have only been included on the
    // previously entered manual results and are now not referenced
    this.deleteAllWriteInCandidatesNotReferenced();
  }

  private getManualResultsFilterAsSql(
    election: Election,
    electionId: Id,
    filter: ManualResultsFilter
  ): [whereParts: string[], params: Bindable[]] {
    const whereParts: string[] = ['manual_results.election_id = ?'];
    const params: Bindable[] = [electionId];
    const { precinctIds, partyIds, ballotStyleGroupIds, votingMethods } =
      filter;

    if (precinctIds) {
      whereParts.push(
        `manual_results.precinct_id in ${asQueryPlaceholders(precinctIds)}`
      );
      params.push(...precinctIds);
    }

    if (partyIds) {
      const primaryType = getPrimaryElectionType(election);

      if (primaryType !== 'combined') {
        const f = partyFilterSql({ primaryType, partyIds });
        whereParts.push(f.clause);
        params.push(...f.params);
      }
    }

    if (ballotStyleGroupIds) {
      whereParts.push(
        `manual_results.ballot_style_group_id in ${asQueryPlaceholders(
          ballotStyleGroupIds
        )}`
      );
      params.push(...ballotStyleGroupIds);
    }

    if (votingMethods) {
      whereParts.push(
        `manual_results.voting_method in ${asQueryPlaceholders(votingMethods)}`
      );
      params.push(...votingMethods);
    }

    return [whereParts, params];
  }

  getManualResults({
    election,
    electionId,
    filter = {},
  }: {
    election: Election;
    electionId: Id;
    filter?: ManualResultsFilter;
  }): ManualResultsRecord[] {
    const [whereParts, params] = this.getManualResultsFilterAsSql(
      election,
      electionId,
      filter
    );

    return (
      this.client.all(
        `
          select
            manual_results.precinct_id as precinctId,
            manual_results.ballot_style_group_id as ballotStyleGroupId,
            manual_results.voting_method as votingMethod,
            manual_results.ballot_count as ballotCount,
            manual_results.contest_results as contestResultsData,
            datetime(manual_results.created_at, 'localtime') as createdAt
          from manual_results
          inner join ballot_styles on
            manual_results.election_id = ballot_styles.election_id and
            manual_results.ballot_style_group_id = ballot_styles.group_id
          where ${whereParts.join(' and ')}
        `,
        ...params
      ) as Array<
        ManualResultsIdentifier & {
          contestResultsData: string;
          ballotCount: number;
          createdAt: string;
        }
      >
    ).map((row) => ({
      precinctId: row.precinctId,
      ballotStyleGroupId: row.ballotStyleGroupId,
      votingMethod: row.votingMethod,
      manualResults: {
        ballotCount: row.ballotCount,
        contestResults: JSON.parse(
          row.contestResultsData
        ) as Tabulation.ManualElectionResults['contestResults'],
      },
      createdAt: convertSqliteTimestampToIso8601(row.createdAt),
    }));
  }

  getManualResultsMetadata({
    election,
    electionId,
    filter = {},
  }: {
    election: Election;
    electionId: Id;
    filter?: ManualResultsFilter;
  }): ManualResultsMetadataRecord[] {
    const [whereParts, params] = this.getManualResultsFilterAsSql(
      election,
      electionId,
      filter
    );

    return (
      this.client.all(
        `
          select
            manual_results.precinct_id as precinctId,
            manual_results.ballot_style_group_id as ballotStyleGroupId,
            manual_results.voting_method as votingMethod,
            manual_results.ballot_count as ballotCount,
            datetime(manual_results.created_at, 'localtime') as createdAt
          from manual_results
          inner join ballot_styles on
            manual_results.election_id = ballot_styles.election_id and
            manual_results.ballot_style_group_id = ballot_styles.group_id
          where ${whereParts.join(' and ')}
        `,
        ...params
      ) as Array<
        ManualResultsIdentifier & {
          ballotCount: number;
          createdAt: string;
        }
      >
    ).map((row) => ({
      precinctId: row.precinctId,
      ballotStyleGroupId: row.ballotStyleGroupId,
      votingMethod: row.votingMethod,
      ballotCount: row.ballotCount,
      createdAt: convertSqliteTimestampToIso8601(row.createdAt),
    }));
  }

  setCvrAdjudicated({
    cvrId,
    machineId,
  }: {
    cvrId: Id;
    machineId?: string;
  }): void {
    this.client.run(`update cvrs set is_adjudicated = 1 where id = ?`, cvrId);

    const electionId = this.getCurrentElectionId();
    if (electionId && machineId) {
      this.completeBallotClaim({ electionId, cvrId, machineId });
    }
  }

  /**
   * Sets whether the election with the given ID has had results marked official.
   */
  setElectionResultsOfficial(electionId: Id, isOfficialResults: boolean): void {
    this.client.run(
      `
        update elections
        set is_official_results = ?
        where id = ?
      `,
      asSqliteBool(isOfficialResults),
      electionId
    );
  }

  getCastVoteRecordsDataVersion(electionId: Id): number {
    const row = this.client.one(
      `
        select
          cvrs_data_version as cvrsDataVersion
        from data_versions
        where election_id = ?
      `,
      electionId
    ) as Optional<{ cvrsDataVersion: number }>;

    return row ? row.cvrsDataVersion : 0;
  }

  addDiagnosticRecord(record: Omit<DiagnosticRecord, 'timestamp'>): void {
    addDiagnosticRecord(this.client, record);
  }

  getMostRecentDiagnosticRecord(
    type: DiagnosticType
  ): DiagnosticRecord | undefined {
    return getMostRecentDiagnosticRecord(this.client, type);
  }

  //
  // Manage machine connections (multi-station)
  //

  setNetworkedMachineStatus(
    machineId: string,
    machineRole: NetworkedMachineRole,
    status: Admin.ClientMachineStatus,
    authType: UserRole | null = null,
    pollingPlaceId: string | null = null,
    registrationError: RegistrationErrorType | null = null
  ): void {
    this.client.run(
      `insert into machines (machine_id, machine_role, status, auth_type, polling_place_id, registration_error, last_seen_at)
       values (?, ?, ?, ?, ?, ?, ?)
       on conflict (machine_id) do update set
         machine_role = excluded.machine_role,
         status = excluded.status,
         auth_type = excluded.auth_type,
         polling_place_id = excluded.polling_place_id,
         registration_error = excluded.registration_error,
         last_seen_at = excluded.last_seen_at`,
      machineId,
      machineRole,
      status,
      authType,
      pollingPlaceId,
      registrationError,
      Date.now()
    );
  }

  getMachine(machineId: string): MachineRecord | undefined {
    return this.client.one(
      `select
         machine_id as machineId,
         machine_role as machineRole,
         status,
         auth_type as authType,
         polling_place_id as pollingPlaceId,
         registration_error as registrationError,
         last_seen_at as lastSeenAt
       from machines
       where machine_id = ?`,
      machineId
    ) as MachineRecord | undefined;
  }

  getMachines(): MachineRecord[] {
    return this.client.all(
      `select
         machine_id as machineId,
         machine_role as machineRole,
         case
           when status = ? and exists (
             select 1 from machine_ballot_adjudication_assignments
             where machine_id = machines.machine_id and status = 'claimed'
           ) then ?
           else machines.status
         end as status,
         auth_type as authType,
         polling_place_id as pollingPlaceId,
         registration_error as registrationError,
         last_seen_at as lastSeenAt
       from machines`,
      Admin.ClientMachineStatus.Active,
      Admin.ClientMachineStatus.Adjudicating
    ) as MachineRecord[];
  }

  cleanupStaleMachines(): void {
    const now = Date.now();
    const staleMachineIds = (
      this.client.all(
        `select machine_id as machineId from machines
         where status != ? and (? - last_seen_at) > ?`,
        Admin.ClientMachineStatus.Offline,
        now,
        STALE_MACHINE_THRESHOLD_MS
      ) as Array<{ machineId: string }>
    ).map((row) => row.machineId);

    if (staleMachineIds.length === 0) return;

    const placeholders = staleMachineIds.map(() => '?').join(', ');

    this.client.run(
      `delete from machine_ballot_adjudication_assignments
       where status = 'claimed' and machine_id in (${placeholders})`,
      ...staleMachineIds
    );

    this.client.run(
      `update machines set status = ?, auth_type = null
       where machine_id in (${placeholders})`,
      Admin.ClientMachineStatus.Offline,
      ...staleMachineIds
    );
  }

  //
  // Adjudication session management
  //

  getIsClientAdjudicationEnabled(): boolean {
    const result = this.client.one(
      'select is_client_adjudication_enabled as isEnabled from settings'
    ) as { isEnabled: number } | undefined;
    return result?.isEnabled === 1;
  }

  setIsClientAdjudicationEnabled(enabled: boolean): void {
    this.client.run(
      'update settings set is_client_adjudication_enabled = ?',
      enabled ? 1 : 0
    );

    // Release all claims on toggle in either direction — clean slate
    const currentElectionId = this.getCurrentElectionId();
    if (currentElectionId) {
      this.releaseAllActiveClaims({ electionId: currentElectionId });
    }
  }

  getScannerImportCounts(
    electionId: Id
  ): Record<string, { cvrCount: number; batchCount: number }> {
    const rows = this.client.all(
      `
        select
          scanner_batches.scanner_id as scannerId,
          count(distinct scanner_batches.id) as batchCount,
          count(cvrs.batch_id) as cvrCount
        from scanner_batches
        left join cvrs
          on cvrs.batch_id = scanner_batches.id
          and cvrs.election_id = scanner_batches.election_id
        where scanner_batches.election_id = ?
        group by scanner_batches.scanner_id
      `,
      electionId
    ) as Array<{ scannerId: string; batchCount: number; cvrCount: number }>;
    return Object.fromEntries(
      rows.map((row) => [
        row.scannerId,
        { cvrCount: row.cvrCount, batchCount: row.batchCount },
      ])
    );
  }

  getMultipleHostsDetected(selfMachineId: string): boolean {
    const count = this.client.one(
      `select count(*) as cnt from machines
       where machine_role = 'admin-host' and status != ? and machine_id != ?`,
      Admin.ClientMachineStatus.Offline,
      selfMachineId
    ) as { cnt: number };
    return count.cnt > 0;
  }

  //
  // Client ballot adjudication assignments
  //

  claimBallotForAdjudication({
    electionId,
    cvrId,
    machineId,
  }: {
    electionId: Id;
    cvrId: Id;
    machineId: string;
  }): boolean {
    const existing = this.client.one(
      `
        select machine_id, status
        from machine_ballot_adjudication_assignments
        where cvr_id = ? and election_id = ?
      `,
      cvrId,
      electionId
    ) as { machine_id: string; status: string } | undefined;

    if (existing) {
      if (existing.status === 'completed') return true;
      return existing.machine_id === machineId;
    }

    try {
      this.client.run(
        `
          insert into machine_ballot_adjudication_assignments
            (cvr_id, election_id, machine_id, claimed_at, status)
          values (?, ?, ?, ?, 'claimed')
        `,
        cvrId,
        electionId,
        machineId,
        Date.now()
      );
      return true;
    } catch {
      // @coverage-exclude: race condition fallback
      return false;
    }
  }

  /**
   * Returns the cvrId of the ballot this machine currently holds an active
   * ('claimed', not yet completed) claim on, if any.
   */
  private getActiveClaimForMachine({
    electionId,
    machineId,
  }: {
    electionId: Id;
    machineId: string;
  }): Optional<Id> {
    const row = this.client.one(
      `
        select cvr_id
        from machine_ballot_adjudication_assignments
        where election_id = ? and machine_id = ? and status = 'claimed'
        limit 1
      `,
      electionId,
      machineId
    ) as { cvr_id: Id } | undefined;
    return row?.cvr_id;
  }

  /**
   * Atomically claim a ballot for adjudication and read its data in a single
   * transaction.
   *
   * - `cvrId` supplied → claim that specific ballot (or confirm an existing
   *   claim). Returns `claim-failed` if another machine holds it.
   * - `afterCvrId` supplied → find the next eligible ballot in queue order
   *   strictly *after* this one and claim it. Returns `ok(undefined)` if
   *   none.
   * - Neither supplied → return the ballot this machine already holds, if
   *   any, otherwise claim the first eligible ballot.
   *
   * On success the caller is guaranteed to hold the claim and receives the
   * resolved cvrId + data.
   */
  claimAndLoadBallotData({
    electionId,
    machineId,
    cvrId,
    afterCvrId,
    escalatedBallotFilter,
  }: {
    electionId: Id;
    machineId: string;
    cvrId?: Id;
    afterCvrId?: Id;
    escalatedBallotFilter?: EscalatedBallotFilter;
  }): Result<
    { cvrId: Id; data: BallotAdjudicationData } | undefined,
    AdjudicationError
  > {
    this.assertElectionExists(electionId);
    return this.withTransaction(() => {
      const cvrIdToClaim =
        cvrId /* specific cvr passed in */ ??
        this.getActiveClaimForMachine({
          electionId,
          machineId,
        }) /* get machines current claim if it exists */ ??
        this.getNextCvrIdForBallotAdjudication({
          electionId,
          machineId,
          afterCvrId,
          escalatedBallotFilter,
        });

      if (!cvrIdToClaim) {
        return ok(undefined);
      }
      if (
        !this.claimBallotForAdjudication({
          electionId,
          cvrId: cvrIdToClaim,
          machineId,
        })
      ) {
        return err({ type: 'claim-failed' });
      }
      const data = this.getBallotAdjudicationData({
        electionId,
        cvrId: cvrIdToClaim,
      });
      return ok({ cvrId: cvrIdToClaim, data });
    });
  }

  completeBallotClaim({
    electionId,
    cvrId,
    machineId,
  }: {
    electionId: Id;
    cvrId: Id;
    machineId: string;
  }): void {
    this.client.run(
      `
        update machine_ballot_adjudication_assignments
        set status = 'completed', completed_at = ?
        where cvr_id = ? and election_id = ? and status = 'claimed'
        and machine_id = ?
      `,
      Date.now(),
      cvrId,
      electionId,
      machineId
    );
  }

  releaseBallotClaim({
    electionId,
    cvrId,
    machineId,
  }: {
    electionId: Id;
    cvrId: Id;
    machineId?: string;
  }): void {
    const machineClause = machineId ? 'and machine_id = ?' : '';
    const params: string[] = [cvrId, electionId];
    if (machineId) params.push(machineId);
    this.client.run(
      `
        delete from machine_ballot_adjudication_assignments
        where cvr_id = ? and election_id = ? and status = 'claimed'
        ${machineClause}
      `,
      ...params
    );
  }

  releaseAllBallotClaimsForMachine({
    electionId,
    machineId,
  }: {
    electionId: Id;
    machineId: string;
  }): void {
    this.client.run(
      `
        delete from machine_ballot_adjudication_assignments
        where election_id = ? and status = 'claimed' and machine_id = ?
      `,
      electionId,
      machineId
    );
  }

  isCvrAdjudicated({ cvrId }: { cvrId: Id }): boolean {
    const row = this.client.one(
      `select is_adjudicated from cvrs where id = ?`,
      cvrId
    ) as { is_adjudicated: number } | undefined;
    return row?.is_adjudicated === 1;
  }

  hasBallotClaim({
    electionId,
    cvrId,
    machineId,
  }: {
    electionId: Id;
    cvrId: Id;
    machineId: string;
  }): boolean {
    const row = this.client.one(
      `
        select 1 from machine_ballot_adjudication_assignments
        where cvr_id = ? and election_id = ? and machine_id = ?
          and status = 'claimed'
      `,
      cvrId,
      electionId,
      machineId
    );
    return row !== undefined;
  }

  releaseAllClaimsForMachine({
    electionId,
    machineId,
  }: {
    electionId: Id;
    machineId: string;
  }): void {
    this.client.run(
      `
        delete from machine_ballot_adjudication_assignments
        where election_id = ? and machine_id = ? and status = 'claimed'
      `,
      electionId,
      machineId
    );
  }

  releaseAllActiveClaims({ electionId }: { electionId: Id }): void {
    this.client.run(
      `
        delete from machine_ballot_adjudication_assignments
        where election_id = ? and status = 'claimed'
      `,
      electionId
    );
  }
}
