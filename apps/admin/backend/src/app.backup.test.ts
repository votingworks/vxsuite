import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { assert, DateWithoutTime, deferred } from '@votingworks/basics';
import {
  electionFamousNames2021Fixtures,
  makeTemporaryDirectory,
  readElectionGeneralDefinition,
} from '@votingworks/fixtures';
import { prepareSignatureFile } from '@votingworks/auth';
import { LogEventId } from '@votingworks/logging';
import {
  BooleanEnvironmentVariableName,
  generateElectionBasedSubfolderName,
  getFeatureFlagMock,
} from '@votingworks/utils';
import {
  attachUsbDrive,
  buildTestEnvironment,
  configureMachine,
  mockMachineLocked,
  mockSystemAdministratorAuth,
} from '../test/app.ts';
import {
  addElectionDefinitionBallotFiles,
  mockDiskSpace,
} from '../test/backup.ts';
import { copy } from './backup/create/copy_step.ts';
import { Backup } from './backup/backup.ts';
import { restoreBackup } from './backup/restore/index.ts';

vi.setConfig({ testTimeout: 30_000 });

const featureFlagMock = getFeatureFlagMock();
vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

vi.mock(
  import('@votingworks/backend'),
  async (importActual): Promise<typeof import('@votingworks/backend')> => ({
    ...(await importActual()),
    getDiskSpaceSummaries: vi.fn(),
  })
);

vi.mock(import('@votingworks/fs'), async () =>
  (await import('../test/mock_fs.ts')).mockFs()
);

vi.mock(
  import('./backup/create/copy_step.ts'),
  async (
    importActual
  ): Promise<typeof import('./backup/create/copy_step.ts')> => {
    const actual = await importActual();
    return { ...actual, copy: vi.fn(actual.copy) };
  }
);

const electionDefinition = readElectionGeneralDefinition();

let env: ReturnType<typeof buildBackupTestEnvironment>;

function buildBackupTestEnvironment() {
  const testEnv = buildTestEnvironment({ fileStore: true });
  const { apiClient, usbPlatform } = testEnv;

  async function attachBackupDrive(): Promise<string> {
    await attachUsbDrive(
      { getUsbDriveStatus: () => apiClient.getBackupDriveStatus() },
      usbPlatform,
      undefined,
      'ext4'
    );
    const status = await apiClient.getBackupDriveStatus();
    assert(status.status === 'mounted', 'backup drive did not mount');
    return status.mountpoint;
  }

  async function waitForBackupToEnd() {
    await vi.waitFor(
      async () => {
        expect((await apiClient.getBackupStatus())?.status).toEqual('ended');
      },
      { timeout: 10_000 }
    );
    const status = await apiClient.getBackupStatus();
    assert(status?.status === 'ended');
    return status;
  }

  return { ...testEnv, attachBackupDrive, waitForBackupToEnd };
}

beforeEach(() => {
  mockDiskSpace();
  env = buildBackupTestEnvironment();
  mockSystemAdministratorAuth(env.auth);
});

afterEach(() => {
  env.peerServer.close();
  featureFlagMock.resetFeatureFlags();
});

function holdNextCopy(): {
  copyStarted: Promise<void>;
  finishCopy: () => void;
} {
  const copyStarted = deferred<void>();
  const copyMayFinish = deferred<void>();
  const realCopy = vi.mocked(copy).getMockImplementation()!;
  vi.mocked(copy).mockImplementationOnce(async (options) => {
    options.onProgressEvent?.({
      type: '4_copying_files',
      copiedCount: 0,
      totalCount: 2,
      copiedBytes: 0,
      totalBytes: 1024,
    });
    copyStarted.resolve();
    await copyMayFinish.promise;
    return realCopy(options);
  });
  return {
    copyStarted: copyStarted.promise,
    finishCopy: () => copyMayFinish.resolve(),
  };
}

test('the backup drive is reported separately from the data drive', async () => {
  const { apiClient, attachBackupDrive } = env;
  expect(await apiClient.getBackupDriveStatus()).toEqual({
    status: 'no_drive',
  });

  const mountpoint = await attachBackupDrive();
  expect(await apiClient.getBackupDriveStatus()).toEqual({
    status: 'mounted',
    mountpoint,
    fstype: 'ext4',
    availableBytes: expect.any(Number),
    totalBytes: expect.any(Number),
  });
  expect(await apiClient.getUsbDriveStatus()).toEqual({ status: 'no_drive' });
});

test('a backup is written to the backup drive and reported as it runs', async () => {
  const { apiClient, auth, logger, attachBackupDrive, waitForBackupToEnd } =
    env;
  await configureMachine(apiClient, auth, electionDefinition);
  const mountpoint = await attachBackupDrive();
  const { copyStarted, finishCopy } = holdNextCopy();

  expect(await apiClient.getBackupStatus()).toBeNull();
  await apiClient.startBackup();
  await copyStarted;
  expect(await apiClient.getBackupStatus()).toEqual({
    status: 'in-progress',
    lastProgressEvent: {
      type: '4_copying_files',
      copiedCount: 0,
      totalCount: 2,
      copiedBytes: 0,
      totalBytes: 1024,
    },
  });

  mockMachineLocked(auth);
  finishCopy();
  const status = await waitForBackupToEnd();
  const backupPath = join(
    mountpoint,
    'vxadmin-backups',
    generateElectionBasedSubfolderName(
      electionDefinition.election,
      electionDefinition.ballotHash
    )
  );
  expect(status.result.unsafeUnwrap().path).toEqual(backupPath);
  expect(existsSync(join(backupPath, 'manifest.json'))).toEqual(true);
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.BackupCreateComplete,
    'system_administrator',
    expect.objectContaining({ disposition: 'success' }),
    undefined
  );
});

test('a restored backup brings back the election definition ballot files', async () => {
  const { apiClient, auth, logger, attachBackupDrive, waitForBackupToEnd } =
    env;
  await configureMachine(apiClient, auth, electionDefinition);
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.ENABLE_ADMIN_ELECTION_DESIGN
  );
  const { electionId, officialBallotsPath } = addElectionDefinitionBallotFiles(
    env.workspace
  );
  await attachBackupDrive();
  await apiClient.startBackup();
  const backupPath = (await waitForBackupToEnd()).result.unsafeUnwrap().path;

  const restoredWorkspaceRoot = makeTemporaryDirectory();
  (
    await restoreBackup({
      backup: backupPath,
      workspacePath: restoredWorkspaceRoot,
      logger,
    })
  ).unsafeUnwrap();

  const restoredEnv = buildTestEnvironment({
    fileStore: true,
    workspaceRoot: restoredWorkspaceRoot,
  });
  try {
    mockSystemAdministratorAuth(restoredEnv.auth);
    const api = restoredEnv.electionDefinitionApiClient;
    expect(await api.getElectionPackageRenderingStatus({ electionId })).toEqual(
      expect.objectContaining({
        status: 'succeeded',
        ballotFilesAvailable: true,
      })
    );

    await attachUsbDrive(restoredEnv.apiClient, restoredEnv.usbPlatform);
    const saveResult = await api.saveElectionPackageBallots({
      electionId,
      ballotMode: 'official',
      filename: 'official-ballots.zip',
    });
    const [savedPath] = saveResult.unsafeUnwrap();
    expect(readFileSync(savedPath!)).toEqual(readFileSync(officialBallotsPath));
  } finally {
    restoredEnv.peerServer.close();
  }
});

test('a backup can be aborted while it runs', async () => {
  const { apiClient, auth, attachBackupDrive, waitForBackupToEnd } = env;
  await configureMachine(apiClient, auth, electionDefinition);
  const mountpoint = await attachBackupDrive();
  const { copyStarted, finishCopy } = holdNextCopy();

  await apiClient.startBackup();
  await copyStarted;
  await apiClient.abortBackup();
  finishCopy();

  const status = await waitForBackupToEnd();
  expect(status.result.err()).toEqual({
    type: 'canceled',
    message: 'Backup canceled',
  });
  expect(
    existsSync(
      join(
        mountpoint,
        'vxadmin-backups',
        generateElectionBasedSubfolderName(
          electionDefinition.election,
          electionDefinition.ballotHash
        )
      )
    )
  ).toEqual(false);
});

test('finishing a backup clears its status so another can start', async () => {
  const { apiClient, auth, attachBackupDrive, waitForBackupToEnd } = env;
  await configureMachine(apiClient, auth, electionDefinition);
  await attachBackupDrive();

  await apiClient.startBackup();
  await waitForBackupToEnd();
  await expect(apiClient.startBackup()).rejects.toThrow();

  await apiClient.finishBackup();
  expect(await apiClient.getBackupStatus()).toBeNull();

  await apiClient.startBackup();
  const status = await waitForBackupToEnd();
  status.result.unsafeUnwrap();
});

test('getLastBackupOnDrive gets the last backup matching the current election', async () => {
  const { apiClient, auth, attachBackupDrive, waitForBackupToEnd } = env;
  await configureMachine(apiClient, auth, electionDefinition);
  expect((await apiClient.getLastBackupOnDrive()).unsafeUnwrap()).toBeNull();
  await attachBackupDrive();
  expect((await apiClient.getLastBackupOnDrive()).unsafeUnwrap()).toBeNull();

  await apiClient.startBackup();
  const status = await waitForBackupToEnd();
  await apiClient.finishBackup();
  const lastBackup = (await apiClient.getLastBackupOnDrive()).unsafeUnwrap();
  expect(lastBackup).toEqual(status.result.unsafeUnwrap().details);
  expect(lastBackup).toEqual({
    machineId: '0000',
    createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/),
    cvrCount: 0,
    election: {
      id: 'election-general',
      title: 'General Election',
      date: new DateWithoutTime('2020-11-03'),
      jurisdictionName: 'Franklin County',
      state: 'State of Hamilton',
    },
  });

  await apiClient.unconfigure();
  await configureMachine(
    apiClient,
    auth,
    electionFamousNames2021Fixtures.readElectionDefinition()
  );
  expect((await apiClient.getLastBackupOnDrive()).unsafeUnwrap()).toBeNull();

  await apiClient.startBackup();
  await waitForBackupToEnd();
  await apiClient.finishBackup();
  expect((await apiClient.getLastBackupOnDrive()).unsafeUnwrap()).toMatchObject(
    {
      election: {
        id: 'election-famous-names',
        title: 'Lincoln Municipal General Election',
      },
    }
  );
});

test('getLastBackupOnDrive returns errors', async () => {
  const { apiClient, auth, attachBackupDrive } = env;
  await configureMachine(apiClient, auth, electionDefinition);
  const mountpoint = await attachBackupDrive();
  const backupsPath = join(mountpoint, 'vxadmin-backups');

  writeFileSync(backupsPath, '');
  expect((await apiClient.getLastBackupOnDrive()).err()).toEqual({
    type: 'not-directory',
    message: `${backupsPath} is not a directory`,
  });
  rmSync(backupsPath);

  const backupPath = join(
    backupsPath,
    generateElectionBasedSubfolderName(
      electionDefinition.election,
      electionDefinition.ballotHash
    )
  );
  mkdirSync(backupPath, { recursive: true });
  expect((await apiClient.getLastBackupOnDrive()).err()).toMatchObject({
    type: 'read-failed',
  });

  const manifestFileContents = JSON.stringify({ version: 99 });
  const signatureFile = await prepareSignatureFile({
    type: 'vxadmin_backup',
    context: 'export',
    manifestFileContents,
  });
  writeFileSync(new Backup(backupPath).manifestPath, manifestFileContents);
  writeFileSync(
    join(backupPath, signatureFile.fileName),
    signatureFile.fileContents
  );
  expect((await apiClient.getLastBackupOnDrive()).err()).toMatchObject({
    type: 'unsupported-version',
    version: 99,
  });
});
