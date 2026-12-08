import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { assert } from '@votingworks/basics';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { LogEventId, mockLogger } from '@votingworks/logging';
import type { Server } from 'node:http';
import {
  electionGridLayoutNewHampshireTestBallotFixtures,
  makeTemporaryDirectory,
} from '@votingworks/fixtures';
import { testDetectDevices } from '@votingworks/backend/test-utils';
import {
  BooleanEnvironmentVariableName,
  buildManualResultsFixture,
  getFeatureFlagMock,
} from '@votingworks/utils';
import { suppressingConsoleOutput } from '@votingworks/test-utils';
import {
  detectMultiUsbDrive,
  SimulatedUsbPlatform,
} from '@votingworks/usb-drive';
import { createMockPrinterHandler } from '@votingworks/printing';
import * as grout from '@votingworks/grout';
import { start } from './server.ts';
import { FileBackedMachineModeController } from './machine_mode.ts';
import type { RestoreApi } from './restore_app.ts';
import {
  ADMIN_WORKSPACE_DATABASE_NAME,
  createWorkspace,
  getRestoreState,
  getWorkspaceControlPath,
  setRestoreState,
} from './util/workspace.ts';
import { importCastVoteRecords } from './cast_vote_records.ts';
import { startHostNetworking, startClientNetworking } from './networking.ts';
import { writeTempElectionZip } from '../test/app.ts';

// Mock modules that start() creates or calls internally
const featureFlagMock = getFeatureFlagMock();
vi.mock(import('@votingworks/usb-drive'), async (importActual) => {
  const actual = await importActual();
  const fixtures = await import('@votingworks/fixtures');
  return {
    ...actual,
    detectMultiUsbDriveFromEnv: ({ logger }) =>
      actual.detectMultiUsbDrive({
        logger,
        platform: new actual.SimulatedUsbPlatform(
          fixtures.makeTemporaryDirectory()
        ),
      }),
  };
});

vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

vi.mock('@votingworks/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@votingworks/auth')>();
  // vi.mock factories are hoisted above imports; resolve test-utils lazily
  // here so `mockConstructor` isn't in TDZ when the factory first runs.
  const { mockConstructor } = await import('@votingworks/test-utils');
  return {
    ...actual,
    DippedSmartCardAuth: vi
      .fn()
      .mockImplementation(
        mockConstructor(() => actual.buildMockDippedSmartCardAuth(vi.fn))
      ),
    MockFileCard: vi.fn(),
    manageOpensslConfig: vi.fn(),
  };
});

vi.mock('@votingworks/backend', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@votingworks/backend')>();
  return {
    ...actual,
    startCpuMetricsLogging: vi.fn(),
  };
});

vi.mock('@votingworks/dev-dock-backend', () => ({
  useDevDockRouter: vi.fn(),
}));

vi.mock('./networking', () => ({
  startHostNetworking: vi.fn(),
  startClientNetworking: vi.fn(),
}));

vi.mock('./multi_station_config', () => ({
  isMultiStationAdjudicationEnabled: () =>
    featureFlagMock.isEnabled(
      BooleanEnvironmentVariableName.ENABLE_MULTI_STATION_ADMIN
    ),
}));

let server: Server | undefined;

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  server?.close();
  server = undefined;
});

test('start with config options', async () => {
  const logger = mockLogger({ fn: vi.fn });
  const usbPlatform = new SimulatedUsbPlatform(makeTemporaryDirectory());
  const multiUsbDrive = detectMultiUsbDrive({ logger, platform: usbPlatform });
  const { printer } = createMockPrinterHandler();

  server = await suppressingConsoleOutput(() =>
    start({
      workspacePath: makeTemporaryDirectory(),
      logger,
      multiUsbDrive,
      printer,
      port: 30005,
      peerPort: 0,
    })
  );

  const address = server.address() as AddressInfo;
  expect(address.port).toEqual(30005);
  expect(logger.log).toHaveBeenCalled();
});

test('errors on start with no workspace', async () => {
  const logger = mockLogger({ fn: vi.fn });

  try {
    await suppressingConsoleOutput(() =>
      start({
        logger,
      })
    );
  } catch (err: unknown) {
    assert(err instanceof Error);
    expect(err.message).toMatch(
      'workspace path could not be determined; pass a workspace or run with ADMIN_WORKSPACE'
    );
    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.WorkspaceConfigurationMessage,
      'system',
      {
        message: expect.stringContaining(
          'workspace path could not be determined'
        ),
        disposition: 'failure',
      }
    );
  }
});

test('discards a workspace an interrupted restore left behind', async () => {
  const logger = mockLogger({ fn: vi.fn });
  const workspacePath = makeTemporaryDirectory();
  // Writing the mode creates the control directory, whose files are settings
  // rather than half-restored data and so must survive the discard.
  FileBackedMachineModeController.forWorkspace(workspacePath).set('host');
  setRestoreState(workspacePath, 'running');
  writeFileSync(join(workspacePath, 'half-copied-file'), 'partial');

  const startedServer = await start({ logger, workspacePath });

  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.BackupRestoreInterrupted,
    'system',
    { message: expect.stringContaining(workspacePath) }
  );
  expect(readdirSync(workspacePath)).not.toContain('half-copied-file');
  expect(getRestoreState(workspacePath)).toBeUndefined();
  expect(
    existsSync(join(getWorkspaceControlPath(workspacePath), 'machine_mode'))
  ).toEqual(true);

  startedServer.close();
});

test('logs device attach/un-attach events', async () => {
  const logger = mockLogger({ fn: vi.fn });
  const usbPlatform = new SimulatedUsbPlatform(makeTemporaryDirectory());
  const multiUsbDrive = detectMultiUsbDrive({ logger, platform: usbPlatform });
  const { printer } = createMockPrinterHandler();

  server = await suppressingConsoleOutput(() =>
    start({
      workspacePath: makeTemporaryDirectory(),
      logger,
      multiUsbDrive,
      printer,
      port: 0,
    })
  );

  testDetectDevices(logger, expect);
});

test('logs when no election results data present at startup', async () => {
  const logger = mockLogger({ fn: vi.fn });
  const usbPlatform = new SimulatedUsbPlatform(makeTemporaryDirectory());
  const multiUsbDrive = detectMultiUsbDrive({ logger, platform: usbPlatform });
  const { printer } = createMockPrinterHandler();

  server = await suppressingConsoleOutput(() =>
    start({
      workspacePath: makeTemporaryDirectory(),
      logger,
      multiUsbDrive,
      printer,
      port: 0,
    })
  );

  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.DataCheckOnStartup,
    'system',
    {
      message:
        'No election results data is present in the database at machine startup.',
      numCvrFiles: 0,
      numManualResults: 0,
    }
  );
});

test('logs when there is stored election results data present at startup', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const { election } = electionDefinition;
  const candidateContestId =
    'State-Representatives-Hillsborough-District-34-b1012d38';

  const logger = mockLogger({ fn: vi.fn });
  const workspace = createWorkspace(makeTemporaryDirectory(), logger);
  const usbPlatform = new SimulatedUsbPlatform(makeTemporaryDirectory());
  const multiUsbDrive = detectMultiUsbDrive({ logger, platform: usbPlatform });
  const { printer } = createMockPrinterHandler();

  // Add CVRs to db
  const { castVoteRecordExport } =
    electionGridLayoutNewHampshireTestBallotFixtures;
  const packageResult = await workspace.store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = packageResult.unsafeUnwrap();
  workspace.store.setCurrentElectionId(electionId);
  workspace.store.setMachineState('DEMO');
  const importResult = await importCastVoteRecords(
    workspace.store,
    castVoteRecordExport.asDirectoryPath(),
    logger
  );
  importResult.assertOk('Unexpected failure to import CVR fixture');

  // Add manual result to db
  workspace.store.setManualResults({
    electionId,
    precinctId: election.precincts[0]!.id,
    ballotStyleGroupId: election.ballotStyles[0]!.groupId,
    votingMethod: 'absentee',
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 10,
      contestResultsSummaries: {
        [candidateContestId]: {
          type: 'candidate',
          ballots: 10,
          overvotes: 0,
          undervotes: 0,
          officialOptionTallies: {
            'Obadiah-Carrigan-5c95145a': 10,
          },
        },
      },
    }),
  });

  server = await suppressingConsoleOutput(() =>
    start({
      workspacePath: workspace.path,
      logger,
      multiUsbDrive,
      printer,
      port: 0,
    })
  );

  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.DataCheckOnStartup,
    'system',
    {
      message:
        'Election results data is present in the database at machine startup.',
      numCvrFiles: 1,
      numManualResults: 1,
    }
  );
});

test('unconfigures at startup when the machine state has changed', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const logger = mockLogger({ fn: vi.fn });
  const workspacePath = makeTemporaryDirectory();
  const workspace = createWorkspace(workspacePath, logger);
  const { electionId } = (
    await workspace.store.importElectionPackage({
      packagePath: await writeTempElectionZip({ electionDefinition }),
    })
  ).unsafeUnwrap();
  workspace.store.setCurrentElectionId(electionId);
  workspace.store.setMachineState('NH');
  workspace.store.close();

  const usbPlatform = new SimulatedUsbPlatform(makeTemporaryDirectory());
  const multiUsbDrive = detectMultiUsbDrive({ logger, platform: usbPlatform });
  const { printer } = createMockPrinterHandler();
  server = await suppressingConsoleOutput(() =>
    start({ workspacePath, logger, multiUsbDrive, printer, port: 0 })
  );

  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ElectionUnconfigured,
    'system',
    {
      message:
        "The machine was automatically unconfigured due to the machine's configuration state setting being changed from NH to DEMO.",
      disposition: 'success',
    }
  );
  const reopened = createWorkspace(workspacePath, logger);
  expect(reopened.store.getCurrentElectionId()).toBeUndefined();
  expect(reopened.store.getMachineState()).toEqual('DEMO');
});

test('does not start networking in host mode without multi-station enabled', async () => {
  const logger = mockLogger({ fn: vi.fn });
  const usbPlatform = new SimulatedUsbPlatform(makeTemporaryDirectory());
  const multiUsbDrive = detectMultiUsbDrive({ logger, platform: usbPlatform });
  const { printer } = createMockPrinterHandler();

  server = await suppressingConsoleOutput(() =>
    start({
      workspacePath: makeTemporaryDirectory(),
      logger,
      multiUsbDrive,
      printer,
      port: 0,
    })
  );

  expect(startHostNetworking).not.toHaveBeenCalled();
  expect(startClientNetworking).not.toHaveBeenCalled();
});

test('starts host networking and peer server when multi-station is enabled', async () => {
  const logger = mockLogger({ fn: vi.fn });
  const usbPlatform = new SimulatedUsbPlatform(makeTemporaryDirectory());
  const multiUsbDrive = detectMultiUsbDrive({ logger, platform: usbPlatform });
  const { printer } = createMockPrinterHandler();

  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.ENABLE_MULTI_STATION_ADMIN
  );

  server = await suppressingConsoleOutput(() =>
    start({
      workspacePath: makeTemporaryDirectory(),
      logger,
      multiUsbDrive,
      printer,
      port: 0,
      peerPort: 0,
    })
  );

  expect(startHostNetworking).toHaveBeenCalledWith(
    expect.objectContaining({ peerPort: 0 })
  );
  expect(startClientNetworking).not.toHaveBeenCalled();

  // Peer app logs ApplicationStartup when listening
  await vi.waitFor(() => {
    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.ApplicationStartup,
      'system',
      expect.objectContaining({
        message: expect.stringContaining('Peer API server running'),
      })
    );
  });

  featureFlagMock.resetFeatureFlags();
});

test('starts client networking in client mode', async () => {
  const workspacePath = makeTemporaryDirectory();
  const logger = mockLogger({ fn: vi.fn });

  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.ENABLE_MULTI_STATION_ADMIN
  );

  server = await suppressingConsoleOutput(() =>
    start({
      workspacePath,
      logger,
      port: 0,
      machineMode: {
        get: () => 'client',
        set: vi.fn().mockThrow('do not set machineMode'),
      },
    })
  );

  expect(startClientNetworking).toHaveBeenCalled();
  expect(startHostNetworking).not.toHaveBeenCalled();

  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.DataCheckOnStartup,
    'system',
    {
      message:
        'No election results data is present in the database at machine startup.',
      numCvrFiles: 0,
      numManualResults: 0,
    }
  );

  featureFlagMock.resetFeatureFlags();
});

test('starts in restore mode when the last boot asked for it, and only then', async () => {
  const logger = mockLogger({ fn: vi.fn });
  const workspacePath = makeTemporaryDirectory();
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.ENABLE_ADMIN_BACKUP_RESTORE
  );
  const usbPlatform = new SimulatedUsbPlatform(makeTemporaryDirectory());
  const multiUsbDrive = detectMultiUsbDrive({ logger, platform: usbPlatform });
  setRestoreState(workspacePath, 'scheduled');

  server = await suppressingConsoleOutput(() =>
    start({ logger, workspacePath, multiUsbDrive, port: 0 })
  );
  const { port } = server.address() as AddressInfo;
  const apiClient = grout.createClient<RestoreApi>({
    baseUrl: `http://localhost:${port}/api`,
  });

  expect(await apiClient.getAppMode()).toEqual('restore');
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.AdminRestoreModeEntered,
    'system',
    { message: expect.stringContaining(workspacePath) }
  );

  // Spent by the reading: the next boot is an ordinary one.
  expect(getRestoreState(workspacePath)).toBeUndefined();

  // Restore mode serves no workspace: it opened no database.
  expect(
    existsSync(join(workspacePath, ADMIN_WORKSPACE_DATABASE_NAME))
  ).toEqual(false);
  featureFlagMock.resetFeatureFlags();
});

test('ignores a request for restore mode when backup and restore are not enabled', async () => {
  const logger = mockLogger({ fn: vi.fn });
  const workspacePath = makeTemporaryDirectory();
  const usbPlatform = new SimulatedUsbPlatform(makeTemporaryDirectory());
  const multiUsbDrive = detectMultiUsbDrive({ logger, platform: usbPlatform });
  const { printer } = createMockPrinterHandler();
  setRestoreState(workspacePath, 'scheduled');

  server = await suppressingConsoleOutput(() =>
    start({ logger, workspacePath, multiUsbDrive, printer, port: 0 })
  );

  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.WorkspaceConfigurationMessage,
    'system',
    {
      message: expect.stringContaining('not enabled'),
      disposition: 'failure',
    }
  );
  expect(logger.log).not.toHaveBeenCalledWith(
    LogEventId.AdminRestoreModeEntered,
    'system',
    expect.anything()
  );

  // Started as a host, and the request is spent all the same.
  expect(
    existsSync(join(workspacePath, ADMIN_WORKSPACE_DATABASE_NAME))
  ).toEqual(true);
  expect(getRestoreState(workspacePath)).toBeUndefined();
});
