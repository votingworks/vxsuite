import { vi } from 'vitest';
import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  electionFamousNames2021Fixtures,
  makeTemporaryDirectory,
} from '@votingworks/fixtures';
import { assertDefined, DateWithoutTime } from '@votingworks/basics';
import {
  DEFAULT_SYSTEM_SETTINGS,
  type ElectionId,
  type Id,
  LanguageCode,
} from '@votingworks/types';
import { BaseLogger, LogSource, mockLogger } from '@votingworks/logging';
import { getDiskSpaceSummaries } from '@votingworks/backend';
import { createWorkspace, type Workspace } from '../src/util/workspace.ts';
import { createBackup } from '../src/backup/create/index.ts';
import { Backup } from '../src/backup/backup.ts';

/**
 * A volume with so much free space that a test using it never has to think
 * about storage limits.
 */
export const GENEROUS_AVAILABLE_KB = 1_000_000_000; // 1 TB

/**
 * Mocks {@link getDiskSpaceSummaries}, reporting `availableKb` free kilobytes
 * for each queried path. Requires the calling test file to have mocked
 * `@votingworks/backend`.
 */
export function mockDiskSpace(
  availableKb: (path: string) => number = () => GENEROUS_AVAILABLE_KB
): void {
  vi.mocked(getDiskSpaceSummaries).mockImplementation((paths) =>
    Promise.resolve(
      paths.map((path) => ({
        path,
        mountpoint: '/',
        total: GENEROUS_AVAILABLE_KB,
        used: 0,
        available: availableKb(path),
      }))
    )
  );
}

/**
 * Creates a workspace in a temporary directory configured with the famous
 * names election as its current election.
 */
export async function makeConfiguredWorkspace(): Promise<Workspace> {
  const logger = new BaseLogger(LogSource.VxAdminService);
  const workspace = createWorkspace(makeTemporaryDirectory(), logger);

  const importResult = await workspace.store.importElectionPackage({
    packagePath: electionFamousNames2021Fixtures.electionPackage.asFilePath(),
  });
  const { electionId } = importResult.unsafeUnwrap();
  workspace.store.setCurrentElectionId(electionId);
  return workspace;
}

/**
 * What {@link addCvrWithBallotImage} added.
 */
export interface AddedCvrWithBallotImage {
  cvrId: Id;

  /**
   * Where the ballot image was written within the workspace.
   */
  imagePath: string;

  /**
   * The ballot image's contents, unique to this `ballotId`.
   */
  imageData: Buffer;
}

/**
 * Adds a single CVR with a ballot image directly via low-level store calls,
 * bypassing the CVR export/import pipeline entirely. Each `ballotId` gets its
 * own batch and CVR file, so this may be called repeatedly to build up a
 * workspace with several images.
 */
export function addCvrWithBallotImage(
  workspace: Workspace,
  { ballotId = 'ballot-1' }: { ballotId?: string } = {}
): AddedCvrWithBallotImage {
  const { store } = workspace;
  const electionId = store.getCurrentElectionId();
  if (!electionId) throw new Error('workspace has no current election');
  const electionRecord = store.getElection(electionId);
  if (!electionRecord) throw new Error('current election not found');
  const { election } = electionRecord.electionDefinition;
  const batchId = `batch-for-${ballotId}`;
  const cvrFileId = `cvr-file-for-${ballotId}`;

  store.addScannerBatch({
    batchId,
    scannerId: 'scanner-1',
    label: 'Batch 1',
    electionId,
    pollingPlaceId: 'polling-place-1',
    startedAt: new Date().toISOString(),
  });
  store.addCastVoteRecordFileRecord({
    id: cvrFileId,
    electionId,
    isTestMode: false,
    filename: 'cvrs.jsonl',
    exportedTimestamp: new Date().toISOString(),
    scannerIds: new Set(['scanner-1']),
    pollingPlaceIds: new Set(),
    batchIds: [batchId],
    source: { type: 'usb', sha256Hash: 'hash' },
  });
  const result = store.addCastVoteRecordFileEntry({
    electionId,
    cvrFileId,
    ballotId,
    cvr: {
      ballotStyleGroupId: assertDefined(election.ballotStyles[0]).groupId,
      batchId,
      card: { type: 'bmd' },
      precinctId: assertDefined(election.precincts[0]).id,
      votes: {},
      votingMethod: 'precinct',
    },
    adjudicationFlags: {
      isBlank: false,
      hasOvervote: false,
      hasUndervote: false,
      hasWriteIn: true,
      hasMarginalMark: false,
      hasCrossoverVote: false,
    },
  });
  if (result.isErr()) {
    throw new Error(`failed to add cvr: ${JSON.stringify(result.err())}`);
  }
  const { cvrId } = result.ok();

  const imageData = Buffer.from(`fake-front-image-data-for-${ballotId}`);
  store.addBallotImage({
    cvrId,
    electionDefinitionId: election.id,
    imageData,
    side: 'front',
  });

  return {
    cvrId,
    imagePath: join(store.getBallotImagesPath(), election.id, `${cvrId}-front`),
    imageData,
  };
}

/**
 * Records an election definition in progress on `workspace`.
 */
export function addInProgressElectionDefinition(
  workspace: Workspace
): ElectionId {
  const electionId = 'design-election';
  workspace.store.electionDefinition.createInProgressElection(
    {
      electionId,
      type: 'general',
      primaryType: null,
      date: new DateWithoutTime('2026-11-03'),
      title: 'Design Election',
      state: 'DEMO',
      jurisdictionName: 'Design Jurisdiction',
      seal: '',
      languageCodes: [LanguageCode.ENGLISH],
    },
    DEFAULT_SYSTEM_SETTINGS,
    'VxDefaultBallot'
  );
  return electionId;
}

/**
 * Records a finalized election definition on `workspace` whose election
 * package built official and test ballot files, and writes those files.
 */
export function addElectionDefinitionBallotFiles(workspace: Workspace): {
  electionId: ElectionId;
  officialBallotsPath: string;
  testBallotsPath: string;
} {
  const { store } = workspace;
  const electionId = addInProgressElectionDefinition(workspace);
  store.electionDefinition.finalizeElection(electionId);
  const officialBallotsRelativePath = join(electionId, 'official-ballots.zip');
  const testBallotsRelativePath = join(electionId, 'test-ballots.zip');
  store.electionDefinition.completeElectionPackage(electionId, {
    ballotHash: 'ballot-hash',
    officialBallotsPath: officialBallotsRelativePath,
    testBallotsPath: testBallotsRelativePath,
  });
  const filesPath = store.getElectionDefinitionFilesPath();
  const officialBallotsPath = join(filesPath, officialBallotsRelativePath);
  const testBallotsPath = join(filesPath, testBallotsRelativePath);
  mkdirSync(join(filesPath, electionId), { recursive: true });
  writeFileSync(officialBallotsPath, 'official ballots');
  writeFileSync(testBallotsPath, 'test ballots');
  return { electionId, officialBallotsPath, testBallotsPath };
}

/**
 * Creates a real, signed backup of a workspace with one CVR and ballot image.
 * Requires the calling test to have mocked disk space, as {@link mockDiskSpace}
 * does.
 */
export async function makeBackup(): Promise<Backup> {
  using source = await makeConfiguredWorkspace();
  addCvrWithBallotImage(source, { ballotId: 'ballot-1' });
  const created = (
    await createBackup({
      workspace: source,
      target: makeTemporaryDirectory(),
      logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
    })
  ).unsafeUnwrap();
  return new Backup(created.path);
}

/**
 * Runs `fn` while a write transaction is held open on `workspace`'s database,
 * standing in for a CVR import, which holds one open across awaits for the
 * whole import. Reaches past the store for the client because nothing else
 * can open a transaction and leave it open, which is the state under test.
 */
export async function whileWriting<T>(
  workspace: Workspace,
  fn: () => Promise<T>
): Promise<T> {
  const dbClient = workspace.store['client'];
  dbClient.run('begin transaction');
  try {
    return await fn();
  } finally {
    dbClient.run('rollback');
  }
}
