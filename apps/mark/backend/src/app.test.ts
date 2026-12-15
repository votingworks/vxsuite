import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { assertDefined, err, find, ok } from '@votingworks/basics';
import {
  electionFamousNames2021Fixtures,
  electionGeneralFixtures,
  electionTwoPartyPrimaryFixtures,
  systemSettings,
} from '@votingworks/fixtures';
import {
  asStoredElectionDefinition,
  mockCardlessVoterUser,
  mockElectionManagerUser,
  mockPollWorkerUser,
  mockSessionExpiresAt,
  createElectionDefinitionCdf,
  suppressingConsoleOutput,
  zipFile,
  toSplitFileElection,
} from '@votingworks/test-utils';
import type { InsertedSmartCardAuthApi } from '@votingworks/auth';
import {
  safeParseSystemSettings,
  DEFAULT_SYSTEM_SETTINGS,
  safeParseJson,
  type SystemSettings,
  SystemSettingsSchema,
  type ElectionDefinition,
  type ElectionDefinitionWithData,
  type PrinterStatus,
  type UiStringsPackage,
  constructElectionKey,
  DEV_MACHINE_ID,
  ElectionPackageFileName,
  type EncodedBallotEntry,
  LATEST_METADATA,
  BallotType,
  pollingPlaceBallotStyles,
  type BallotStyleId,
  type PrecinctId,
  type BallotStyle,
  type Election,
} from '@votingworks/types';
import {
  CONFIGURATION_PACKAGE_FOLDER,
  BooleanEnvironmentVariableName,
  generateElectionBasedSubfolderName,
  getFeatureFlagMock,
  getMockMultiLanguageElectionDefinition,
  generateMockVotes,
} from '@votingworks/utils';

import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import {
  mockElectionPackageFileTree,
  type PartialElectionPackage,
} from '@votingworks/backend/test-utils';
import type { Server } from 'node:http';
import type * as grout from '@votingworks/grout';
import type { MockUsbDrive } from '@votingworks/usb-drive/mocks';
import { LogEventId, type Logger } from '@votingworks/logging';
import {
  HP_4001_PRINTER_CONFIG,
  JOB_SETTLEMENT_POLL_INTERVAL_MS,
  type MemoryPrinterHandler,
} from '@votingworks/printing';
import { configureStoreForTest } from '@votingworks/backend/vitest-utils';
import type { MockBarcodeClient } from '@votingworks/barcode-reader';
import { createApp } from '../test/app_helpers.ts';
import type { Api } from './app.ts';
import type { ElectionState, PrintCalibration } from './index.ts';
import {
  isAccessibleControllerAttached,
  isPatInputAttached,
} from './util/accessible_controller.ts';
import type { Workspace } from './util/workspace.ts';
import { getMockAudioPlayer } from './audio/player.ts';
import { encodeBallotStyleQrCode } from '../test/barcode_helpers.ts';

const electionGeneralDefinition =
  electionGeneralFixtures.readElectionDefinition();
const { election: electionGeneral } = electionGeneralDefinition;
const electionFamousNamesDefinition =
  electionFamousNames2021Fixtures.readElectionDefinition();
const mockFeatureFlagger = getFeatureFlagMock();
const PRINT_SETTLEMENT_WAIT_OPTIONS = {
  timeout: JOB_SETTLEMENT_POLL_INTERVAL_MS * 10,
} as const;

vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag) => mockFeatureFlagger.isEnabled(flag),
}));

vi.mock(import('./util/accessible_controller.ts'), async (importActual) => ({
  ...(await importActual()),
  isAccessibleControllerAttached: vi.fn().mockResolvedValue(true),
  isPatInputAttached: vi.fn().mockResolvedValue(true),
}));

vi.mock(import('@votingworks/test-decks'), async (importActual) => ({
  ...(await importActual()),
  createSummaryBallotTestDeck: () => Promise.resolve(undefined),
}));

// Ballots embed a `ballotAuditId` (a random UUID) in their QR code. Pin it so
// printed-ballot PDF snapshots are deterministic.
vi.mock('node:crypto', async (importActual) => ({
  ...(await importActual<typeof import('node:crypto')>()),
  // oxlint-disable-next-line vx/gts-identifiers
  randomUUID: () => '00000000-0000-0000-0000-000000000000',
}));

let apiClient: grout.Client<Api>;
let logger: Logger;
let mockAuth: InsertedSmartCardAuthApi;
let mockUsbDrive: MockUsbDrive;
let mockPrinterHandler: MemoryPrinterHandler;
let server: Server;
let workspace: Workspace;
let mockBarcodeClient: MockBarcodeClient;

function mockElectionManagerAuth(electionDefinition: ElectionDefinition) {
  vi.mocked(mockAuth.getAuthStatus).mockImplementation(() =>
    Promise.resolve({
      status: 'logged_in',
      user: mockElectionManagerUser({
        electionKey: constructElectionKey(electionDefinition.election),
      }),
      sessionExpiresAt: mockSessionExpiresAt(),
    })
  );
}

function mockPollWorkerAuth(electionDefinition: ElectionDefinition) {
  vi.mocked(mockAuth.getAuthStatus).mockImplementation(() =>
    Promise.resolve({
      status: 'logged_in',
      user: mockPollWorkerUser({
        electionKey: constructElectionKey(electionDefinition.election),
      }),
      sessionExpiresAt: mockSessionExpiresAt(),
    })
  );
}

function mockCardlessVoterAuth(sessionId = 'session-id') {
  vi.mocked(mockAuth.getAuthStatus).mockImplementation(() =>
    Promise.resolve({
      status: 'logged_in',
      user: mockCardlessVoterUser({ sessionId }),
      sessionExpiresAt: mockSessionExpiresAt(),
    })
  );
}

function mockNoCard() {
  vi.mocked(mockAuth.getAuthStatus).mockImplementation(() =>
    Promise.resolve({
      status: 'logged_out',
      reason: 'no_card',
    })
  );
}

beforeEach(() => {
  mockFeatureFlagger.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_ELECTION_PACKAGE_AUTHENTICATION
  );

  ({
    apiClient,
    mockAuth,
    mockUsbDrive,
    mockPrinterHandler,
    mockBarcodeClient,
    server,
    logger,
    workspace,
  } = createApp());
});

afterEach(() => {
  server?.close();
});

test('uses machine config from env', async () => {
  const originalEnv = process.env;
  process.env = {
    ...originalEnv,
    VX_MACHINE_ID: 'test-machine-id',
    VX_CODE_VERSION: 'test-code-version',
    VX_SCREEN_ORIENTATION: 'landscape',
  };

  expect(await apiClient.getMachineConfig()).toEqual({
    machineId: 'test-machine-id',
    codeVersion: 'test-code-version',
    screenOrientation: 'landscape',
  });

  process.env = originalEnv;
});

test('uses default machine config if not set', async () => {
  expect(await apiClient.getMachineConfig()).toEqual({
    machineId: DEV_MACHINE_ID,
    codeVersion: 'dev',
    screenOrientation: 'portrait',
  });
});

test('configureElectionPackageFromUsb reads to and writes from store', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();

  mockElectionManagerAuth(electionDefinition);

  mockUsbDrive.insertUsbDrive(
    await mockElectionPackageFileTree({
      electionDefinition,
      systemSettings: safeParseJson(
        systemSettings.asText(),
        SystemSettingsSchema
      ).unsafeUnwrap(),
    })
  );

  (await apiClient.configureElectionPackageFromUsb()).unsafeUnwrap();
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionConfigured,
    expect.objectContaining({
      disposition: 'success',
    })
  );

  const readResult = await apiClient.getSystemSettings();
  expect(readResult).toEqual(
    safeParseSystemSettings(systemSettings.asText()).unsafeUnwrap()
  );
  const electionRecord = await apiClient.getElectionRecord();
  expect(electionRecord).toEqual({
    electionDefinition: asStoredElectionDefinition(electionDefinition),
    electionPackageHash: expect.any(String),
  });
});

describe('configure populates ballot meta store', () => {
  const fixtures = electionFamousNames2021Fixtures;
  const electionDefinition = fixtures.readElectionDefinition();
  const { election } = electionDefinition;

  test('for single-file elections', async () => {
    mockElectionManagerAuth(electionDefinition);

    await configureFromUsb({
      electionDefinition,
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        splitElectionDefinition: false,
      },
    });

    for (const bs of election.ballotStyles) {
      expect(
        workspace.store.getBallotPositionsStore().getPositions(bs.id)
      ).toEqual(bs.ballotPositions);

      const orderings = await apiClient.getCandidateOrderings({
        ballotStyleGroupId: bs.groupId,
      });
      expect(orderings).toEqual(bs.orderedCandidatesByContest);
    }
  });

  test('for split-file elections', async () => {
    mockElectionManagerAuth(electionDefinition);

    const splitElection = toSplitFileElection(election);

    await configureFromUsb({
      ballotPositions: splitElection.ballotPositions,
      candidateOrderings: splitElection.candidateOrderings,
      electionDefinition: {
        ballotHash: 'unused',
        election: splitElection.election,
        electionData: Buffer.from(JSON.stringify(splitElection.election)),
      },
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        splitElectionDefinition: true,
      },
    });

    const electionRecord = workspace.store.getElectionRecord();
    const storedElection = electionRecord?.electionDefinition.election;
    expect(storedElection).toEqual(splitElection.election);

    for (const bs of election.ballotStyles) {
      expect(
        workspace.store.getBallotPositionsStore().getPositions(bs.id)
      ).toEqual(bs.ballotPositions);

      const orderings = await apiClient.getCandidateOrderings({
        ballotStyleGroupId: bs.groupId,
      });
      expect(orderings).toEqual(bs.orderedCandidatesByContest);
    }
  });
});

async function configureFromUsb(pkg: PartialElectionPackage) {
  mockUsbDrive.insertUsbDrive(await mockElectionPackageFileTree(pkg));
  const res = await apiClient.configureElectionPackageFromUsb();
  res.unsafeUnwrap();
}

test('configureElectionPackageFromUsb cleans up when ballot streaming fails', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  mockElectionManagerAuth(electionDefinition);
  mockUsbDrive.insertUsbDrive({
    [generateElectionBasedSubfolderName(
      electionDefinition.election,
      electionDefinition.ballotHash
    )]: {
      [CONFIGURATION_PACKAGE_FOLDER]: {
        'test-election-package.zip': await zipFile({
          [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
          [ElectionPackageFileName.METADATA]: JSON.stringify(LATEST_METADATA),
          [ElectionPackageFileName.SYSTEM_SETTINGS]: JSON.stringify(
            DEFAULT_SYSTEM_SETTINGS
          ),
          [ElectionPackageFileName.APP_STRINGS]: JSON.stringify({}),
          [ElectionPackageFileName.BALLOTS]: 'not a valid ballot line',
        }),
      },
    },
  });

  await expect(apiClient.configureElectionPackageFromUsb()).rejects.toThrow();
  expect(await apiClient.getElectionRecord()).toBeNull();
});

test('configureElectionPackageFromUsb cleans up when audio clip streaming fails', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  mockElectionManagerAuth(electionDefinition);
  mockUsbDrive.insertUsbDrive({
    [generateElectionBasedSubfolderName(
      electionDefinition.election,
      electionDefinition.ballotHash
    )]: {
      [CONFIGURATION_PACKAGE_FOLDER]: {
        'test-election-package.zip': await zipFile({
          [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
          [ElectionPackageFileName.METADATA]: JSON.stringify(LATEST_METADATA),
          [ElectionPackageFileName.SYSTEM_SETTINGS]: JSON.stringify(
            DEFAULT_SYSTEM_SETTINGS
          ),
          [ElectionPackageFileName.APP_STRINGS]: JSON.stringify({}),
          [ElectionPackageFileName.AUDIO_CLIPS]: 'not a valid audio clip line',
        }),
      },
    },
  });

  await expect(apiClient.configureElectionPackageFromUsb()).rejects.toThrow();
  expect(await apiClient.getElectionRecord()).toBeNull();
});

test('configureElectionPackageFromUsb stores ballots when present in election package', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();

  mockElectionManagerAuth(electionDefinition);

  const mockBallotPdfData = 'mock-pdf-data-for-test';
  const mockBallotPdfBase64 = Buffer.from(mockBallotPdfData).toString('base64');

  const ballots: EncodedBallotEntry[] = [
    {
      ballotStyleId: '1',
      precinctId: '23',
      ballotType: BallotType.Precinct,
      ballotMode: 'official',
      encodedBallot: mockBallotPdfBase64,
    },
  ];

  mockUsbDrive.insertUsbDrive(
    await mockElectionPackageFileTree({
      electionDefinition,
      systemSettings: safeParseJson(
        systemSettings.asText(),
        SystemSettingsSchema
      ).unsafeUnwrap(),
      ballots,
    })
  );

  (await apiClient.configureElectionPackageFromUsb()).unsafeUnwrap();

  // Verify that the ballots were stored in the database
  const { store } = workspace;
  const retrievedBallot = assertDefined(
    store.getBallot({
      ballotStyleId: '1',
      precinctId: '23',
      isLiveMode: true,
    })
  );
  expect(retrievedBallot.encodedBallot).toEqual(mockBallotPdfBase64);
  expect(retrievedBallot.ballotType).toEqual(BallotType.Precinct);
  expect(retrievedBallot.ballotMode).toEqual('official');
});

test('unconfigureMachine deletes system settings and election definition', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();

  mockElectionManagerAuth(electionDefinition);

  mockUsbDrive.insertUsbDrive(
    await mockElectionPackageFileTree({
      electionDefinition,
      systemSettings: safeParseJson(
        systemSettings.asText(),
        SystemSettingsSchema
      ).unsafeUnwrap(),
    })
  );

  (await apiClient.configureElectionPackageFromUsb()).unsafeUnwrap();
  await apiClient.unconfigureMachine();
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionUnconfigured,
    expect.objectContaining({
      disposition: 'success',
    })
  );

  const readResult = await apiClient.getSystemSettings();
  expect(readResult).toEqual(DEFAULT_SYSTEM_SETTINGS);
  const electionRecord = await apiClient.getElectionRecord();
  expect(electionRecord).toBeNull();
});

test('unconfigureMachine re-enables USB ports', async () => {
  await apiClient.toggleUsbPorts({ action: 'disable' });
  expect(await apiClient.getUsbPortStatus()).toEqual({ enabled: false });

  await apiClient.unconfigureMachine();

  expect(await apiClient.getUsbPortStatus()).toEqual({ enabled: true });
});

test('configureElectionPackageFromUsb throws when no USB drive mounted', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  mockElectionManagerAuth(electionDefinition);

  mockUsbDrive.usbDrive.status
    .expectCallWith()
    .resolves({ status: 'no_drive' });
  await suppressingConsoleOutput(async () => {
    await expect(apiClient.configureElectionPackageFromUsb()).rejects.toThrow(
      'No USB drive mounted'
    );
  });
});

test('configureElectionPackageFromUsb returns an error if election package parsing fails', async () => {
  // Lack of auth will cause election package reading to throw
  vi.mocked(mockAuth.getAuthStatus).mockImplementation(() =>
    Promise.resolve({
      status: 'logged_out',
      reason: 'no_card',
    })
  );

  mockUsbDrive.insertUsbDrive({
    'some-election': {
      [CONFIGURATION_PACKAGE_FOLDER]: {
        'test-election-package.zip': Buffer.from("doesn't matter"),
      },
    },
  });

  const result = await apiClient.configureElectionPackageFromUsb();
  expect(result).toEqual(
    err({ type: 'auth_required_before_election_package_load' })
  );
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionConfigured,
    expect.objectContaining({
      disposition: 'failure',
    })
  );
});

test('configure with CDF election', async () => {
  const cdfElectionDefinition = createElectionDefinitionCdf(electionGeneral);
  mockElectionManagerAuth(cdfElectionDefinition);

  mockUsbDrive.insertUsbDrive(
    await mockElectionPackageFileTree({
      electionDefinition: cdfElectionDefinition,
      systemSettings: safeParseJson(
        systemSettings.asText(),
        SystemSettingsSchema
      ).unsafeUnwrap(),
    })
  );

  (await apiClient.configureElectionPackageFromUsb()).unsafeUnwrap();

  const electionRecord = await apiClient.getElectionRecord();
  expect(electionRecord?.electionDefinition.election.id).toEqual(
    electionGeneral.id
  );

  // Ensure loading auth election key from db works
  expect(await apiClient.getAuthStatus()).toMatchObject({
    status: 'logged_in',
  });
});

test('usbDrive', async () => {
  const { usbDrive } = mockUsbDrive;

  usbDrive.status.expectCallWith().resolves({ status: 'no_drive' });
  expect(await apiClient.getUsbDriveStatus()).toEqual({
    status: 'no_drive',
  });

  usbDrive.eject.expectCallWith().resolves();
  await apiClient.ejectUsbDrive();

  mockElectionManagerAuth(
    electionFamousNames2021Fixtures.readElectionDefinition()
  );
  usbDrive.eject.expectCallWith().resolves();
  await apiClient.ejectUsbDrive();
});

async function expectElectionState(expected: Partial<ElectionState>) {
  await vi.waitFor(async () => {
    expect(await apiClient.getElectionState()).toMatchObject(expected);
  }, PRINT_SETTLEMENT_WAIT_OPTIONS);
}

async function configureMachine(
  usbDrive: MockUsbDrive,
  electionDefinition: ElectionDefinitionWithData,
  uiStrings?: UiStringsPackage,
  systemSettingsOverrides: Partial<SystemSettings> = {}
) {
  mockElectionManagerAuth(electionDefinition);

  usbDrive.insertUsbDrive(
    await mockElectionPackageFileTree({
      electionDefinition,
      systemSettings: {
        ...safeParseJson(
          systemSettings.asText(),
          SystemSettingsSchema
        ).unsafeUnwrap(),
        ...systemSettingsOverrides,
      },
      uiStrings,
    })
  );

  (await apiClient.configureElectionPackageFromUsb()).unsafeUnwrap();

  usbDrive.removeUsbDrive();
  mockNoCard();
}

test('configureMachine auto-selects polling place for single-location election', async () => {
  const fixtures = electionTwoPartyPrimaryFixtures;
  const def = fixtures.makeSinglePrecinctElectionDefinition();
  const defaultPollingPlace = assertDefined(def.election.pollingPlaces?.[0]);

  await configureMachine(mockUsbDrive, def);

  await expectElectionState({
    pollingPlaceId: defaultPollingPlace.id,
  });
});

test('polls state', async () => {
  await expectElectionState({ pollsState: 'polls_closed_initial' });

  await configureMachine(
    mockUsbDrive,
    electionFamousNames2021Fixtures.readElectionDefinition()
  );
  await expectElectionState({ pollsState: 'polls_closed_initial' });

  mockPollWorkerAuth(electionFamousNames2021Fixtures.readElectionDefinition());
  await apiClient.setPollsState({ pollsState: 'polls_open' });
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.PollsOpened,
    'poll_worker',
    { disposition: 'success' }
  );
  await expectElectionState({ pollsState: 'polls_open' });

  await apiClient.setPollsState({ pollsState: 'polls_paused' });
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.VotingPaused,
    'poll_worker',
    { disposition: 'success' }
  );
  await expectElectionState({ pollsState: 'polls_paused' });

  await apiClient.setPollsState({ pollsState: 'polls_open' });
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.VotingResumed,
    'poll_worker',
    { disposition: 'success' }
  );
  await expectElectionState({ pollsState: 'polls_open' });

  await apiClient.setPollsState({ pollsState: 'polls_closed_final' });
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.PollsClosed,
    'poll_worker',
    { disposition: 'success' }
  );
  await expectElectionState({ pollsState: 'polls_closed_final' });

  // system admin resetting polls to paused
  await apiClient.setPollsState({ pollsState: 'polls_paused' });
  await expectElectionState({ pollsState: 'polls_paused' });
});

test('"test" mode', async () => {
  await expectElectionState({ isTestMode: true });

  await configureMachine(
    mockUsbDrive,
    electionFamousNames2021Fixtures.readElectionDefinition()
  );

  await apiClient.setTestMode({ isTestMode: false });
  await expectElectionState({ isTestMode: false });
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.TogglingTestMode,
    {
      message: 'Toggling from test to official mode',
      isTestMode: false,
    }
  );
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ToggledTestMode,
    {
      disposition: 'success',
      message: 'Successfully toggled from test to official mode.',
      isTestMode: false,
    }
  );

  await apiClient.setTestMode({ isTestMode: true });
  await expectElectionState({ isTestMode: true });
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.TogglingTestMode,
    {
      message: 'Toggling from official to test mode',
      isTestMode: true,
    }
  );
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ToggledTestMode,
    {
      disposition: 'success',
      message: 'Successfully toggled from official to test mode.',
      isTestMode: true,
    }
  );
});

test('barcode activation mode', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  await configureMachine(mockUsbDrive, electionDefinition, undefined, {
    allowPrintingBlankBallotsFromVxMark: true,
  });

  expect(await apiClient.getBarcodeActivationMode()).toEqual('voter_session');

  await apiClient.setBarcodeActivationMode({ mode: 'ballot_printing' });
  expect(await apiClient.getBarcodeActivationMode()).toEqual('ballot_printing');
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(LogEventId.Info, {
    disposition: 'success',
    message: 'User set the barcode activation mode to ballot_printing',
  });

  await apiClient.setBarcodeActivationMode({ mode: 'voter_session' });
  expect(await apiClient.getBarcodeActivationMode()).toEqual('voter_session');
});

test('cannot set ballot printing barcode activation mode when ballot printing is not allowed', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  await configureMachine(mockUsbDrive, electionDefinition);

  await expect(
    apiClient.setBarcodeActivationMode({ mode: 'ballot_printing' })
  ).rejects.toThrow('Ballot printing is not enabled in the system settings');
  expect(await apiClient.getBarcodeActivationMode()).toEqual('voter_session');
});

function mockPollWorkerSession(sessionExpiresAt: Date) {
  vi.mocked(mockAuth.getAuthStatus).mockResolvedValue({
    status: 'logged_in',
    user: mockPollWorkerUser({
      electionKey: constructElectionKey(electionFamousNamesDefinition.election),
    }),
    sessionExpiresAt,
  });
}

function emitBallotStyleScan(qrCode: {
  ballotStyleId: BallotStyleId;
  precinctId: PrecinctId;
}) {
  mockBarcodeClient.emitScan(
    new TextEncoder().encode(encodeBallotStyleQrCode(qrCode))
  );
}

async function setUpBarcodeActivation(
  mode: 'voter_session' | 'ballot_printing'
) {
  const { election } = electionFamousNamesDefinition;
  await configureMachine(
    mockUsbDrive,
    electionFamousNamesDefinition,
    undefined,
    {
      bmdEnableQrBallotActivation: true,
      allowPrintingBlankBallotsFromVxMark: true,
    }
  );
  const place = assertDefined(
    election.pollingPlaces?.find(
      (p) => pollingPlaceBallotStyles(election, p).length >= 2
    )
  );
  await apiClient.setPollingPlaceId({ id: place.id });
  await apiClient.setPollsState({ pollsState: 'polls_open' });
  await apiClient.setBarcodeActivationMode({ mode });

  const [firstRequest, secondRequest] = pollingPlaceBallotStyles(
    election,
    place
  ).map((ballotStyle) => ({
    ballotStyleId: ballotStyle.id,
    precinctId: assertDefined(
      ballotStyle.precincts.find((id) => id in place.precincts)
    ),
  }));
  const sessionExpiresAt = new Date('2030-01-01T00:00:00Z');
  mockPollWorkerSession(sessionExpiresAt);

  return {
    sessionExpiresAt,
    firstRequest: assertDefined(firstRequest),
    secondRequest: assertDefined(secondRequest),
  };
}

test('a barcode scan in ballot printing mode creates a pending print request', async () => {
  const { firstRequest } = await setUpBarcodeActivation('ballot_printing');
  expect(await apiClient.getPendingBarcodePrintRequest()).toBeNull();

  emitBallotStyleScan(firstRequest);
  await vi.waitFor(async () =>
    expect(await apiClient.getPendingBarcodePrintRequest()).toEqual(
      firstRequest
    )
  );
  expect(mockAuth.startCardlessVoterSession).not.toHaveBeenCalled();

  await apiClient.clearPendingBarcodePrintRequest();
  expect(await apiClient.getPendingBarcodePrintRequest()).toBeNull();
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(LogEventId.Info, {
    message: 'Pending barcode ballot print request was cleared',
  });
});

test('a barcode scan while a print request is pending is ignored', async () => {
  const { firstRequest, secondRequest } =
    await setUpBarcodeActivation('ballot_printing');

  emitBallotStyleScan(firstRequest);
  await vi.waitFor(async () =>
    expect(await apiClient.getPendingBarcodePrintRequest()).toEqual(
      firstRequest
    )
  );

  emitBallotStyleScan(secondRequest);
  await vi.waitFor(() =>
    expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
      LogEventId.BarcodeScanned,
      expect.objectContaining({ ...secondRequest, disposition: 'failure' })
    )
  );
  expect(await apiClient.getPendingBarcodePrintRequest()).toEqual(firstRequest);
});

test('a pending print request is dropped when the poll worker session ends', async () => {
  const { firstRequest, sessionExpiresAt } =
    await setUpBarcodeActivation('ballot_printing');

  emitBallotStyleScan(firstRequest);
  await vi.waitFor(async () =>
    expect(await apiClient.getPendingBarcodePrintRequest()).toEqual(
      firstRequest
    )
  );
  mockNoCard();
  expect(await apiClient.getPendingBarcodePrintRequest()).toBeNull();
  mockPollWorkerSession(sessionExpiresAt);
  expect(await apiClient.getPendingBarcodePrintRequest()).toBeNull();

  emitBallotStyleScan(firstRequest);
  await vi.waitFor(async () =>
    expect(await apiClient.getPendingBarcodePrintRequest()).toEqual(
      firstRequest
    )
  );
  mockPollWorkerSession(new Date(sessionExpiresAt.getTime() + 1000));
  expect(await apiClient.getPendingBarcodePrintRequest()).toBeNull();
});

test('a barcode scan replaces a pending print request from an earlier poll worker session', async () => {
  const { firstRequest, secondRequest, sessionExpiresAt } =
    await setUpBarcodeActivation('ballot_printing');

  emitBallotStyleScan(firstRequest);
  await vi.waitFor(() =>
    expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
      LogEventId.Info,
      expect.objectContaining({ ...firstRequest, disposition: 'success' })
    )
  );

  mockPollWorkerSession(new Date(sessionExpiresAt.getTime() + 1000));
  emitBallotStyleScan(secondRequest);
  await vi.waitFor(() =>
    expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
      LogEventId.Info,
      expect.objectContaining({ ...secondRequest, disposition: 'success' })
    )
  );
  expect(await apiClient.getPendingBarcodePrintRequest()).toEqual(
    secondRequest
  );
});

test('a pending print request survives a poll worker session extension', async () => {
  const { firstRequest, sessionExpiresAt } =
    await setUpBarcodeActivation('ballot_printing');

  emitBallotStyleScan(firstRequest);
  await vi.waitFor(async () =>
    expect(await apiClient.getPendingBarcodePrintRequest()).toEqual(
      firstRequest
    )
  );

  const extendedSessionExpiresAt = new Date(
    sessionExpiresAt.getTime() + 60 * 60 * 1000
  );
  await apiClient.updateSessionExpiry({
    sessionExpiresAt: extendedSessionExpiresAt,
  });
  mockPollWorkerSession(extendedSessionExpiresAt);
  expect(await apiClient.getPendingBarcodePrintRequest()).toEqual(firstRequest);
});

test.each<{
  description: string;
  clear: () => Promise<void>;
}>([
  {
    description: 'polls state change',
    clear: () => apiClient.setPollsState({ pollsState: 'polls_paused' }),
  },
  {
    description: 'barcode activation mode change',
    clear: () => apiClient.setBarcodeActivationMode({ mode: 'voter_session' }),
  },
  {
    description: 'unconfiguring the machine',
    clear: () => apiClient.unconfigureMachine(),
  },
])('a pending print request is cleared by $description', async ({ clear }) => {
  const { firstRequest, sessionExpiresAt } =
    await setUpBarcodeActivation('ballot_printing');

  emitBallotStyleScan(firstRequest);
  await vi.waitFor(async () =>
    expect(await apiClient.getPendingBarcodePrintRequest()).toEqual(
      firstRequest
    )
  );

  await clear();
  mockPollWorkerSession(sessionExpiresAt);
  expect(await apiClient.getPendingBarcodePrintRequest()).toBeNull();
});

test('a barcode scan in voter session mode does not create a pending print request', async () => {
  const { firstRequest } = await setUpBarcodeActivation('voter_session');

  emitBallotStyleScan(firstRequest);
  await vi.waitFor(() =>
    expect(mockAuth.startCardlessVoterSession).toHaveBeenCalledWith(
      expect.anything(),
      firstRequest
    )
  );
  expect(await apiClient.getPendingBarcodePrintRequest()).toBeNull();
});

test('isTestModeAvailable is true when the print flow does not need pre-rendered ballots', async () => {
  // Summary mode (the default) renders ballots on the fly, so test mode is
  // available even without pre-rendered test ballots.
  await configureMachine(
    mockUsbDrive,
    electionFamousNames2021Fixtures.readElectionDefinition()
  );
  await expectElectionState({ isTestMode: true, isTestModeAvailable: true });
});

test('forces official mode and marks test mode unavailable when a pre-rendered flow lacks test ballots', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const officialOnlyBallots: EncodedBallotEntry[] = [
    {
      ballotStyleId: '1',
      precinctId: '23',
      ballotType: BallotType.Precinct,
      ballotMode: 'official',
      encodedBallot: Buffer.from('official-pdf').toString('base64'),
    },
  ];

  mockElectionManagerAuth(electionDefinition);
  mockUsbDrive.insertUsbDrive(
    await mockElectionPackageFileTree({
      electionDefinition,
      systemSettings: {
        ...safeParseJson(
          systemSettings.asText(),
          SystemSettingsSchema
        ).unsafeUnwrap(),
        bmdPrintMode: 'bubble_ballot',
      },
      ballots: officialOnlyBallots,
    })
  );
  (await apiClient.configureElectionPackageFromUsb()).unsafeUnwrap();
  mockUsbDrive.removeUsbDrive();
  mockNoCard();

  // The machine defaults to test mode, but since test ballots are missing for
  // a pre-rendered flow, it's forced into official mode and the toggle disabled.
  await expectElectionState({ isTestMode: false, isTestModeAvailable: false });
});

test('isTestModeAvailable is true when a pre-rendered flow has test ballots', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const ballots: EncodedBallotEntry[] = [
    {
      ballotStyleId: '1',
      precinctId: '23',
      ballotType: BallotType.Precinct,
      ballotMode: 'test',
      encodedBallot: Buffer.from('test-pdf').toString('base64'),
    },
  ];

  mockElectionManagerAuth(electionDefinition);
  mockUsbDrive.insertUsbDrive(
    await mockElectionPackageFileTree({
      electionDefinition,
      systemSettings: {
        ...safeParseJson(
          systemSettings.asText(),
          SystemSettingsSchema
        ).unsafeUnwrap(),
        bmdPrintMode: 'bubble_ballot',
      },
      ballots,
    })
  );
  (await apiClient.configureElectionPackageFromUsb()).unsafeUnwrap();
  mockUsbDrive.removeUsbDrive();
  mockNoCard();

  await expectElectionState({ isTestMode: true, isTestModeAvailable: true });
});

test('set polling place', async () => {
  expect((await apiClient.getElectionState()).pollingPlaceId).toBeUndefined();

  const electionDef = electionFamousNames2021Fixtures.readElectionDefinition();
  const { election } = electionDef;
  await configureMachine(mockUsbDrive, electionDef);

  expect((await apiClient.getElectionState()).pollingPlaceId).toBeUndefined();

  const place = assertDefined(election.pollingPlaces?.[0]);
  await apiClient.setPollingPlaceId({ id: place.id });
  await expectElectionState({ pollingPlaceId: place.id });

  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.PollingPlaceChanged,
    {
      disposition: 'success',
      message: `User set the polling place for the machine to ${place.name}`,
    }
  );
});

test('printer status', async () => {
  expect(await apiClient.getPrinterStatus()).toEqual<PrinterStatus>({
    connected: false,
  });

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  expect(await apiClient.getPrinterStatus()).toMatchObject<PrinterStatus>({
    connected: true,
    config: HP_4001_PRINTER_CONFIG,
  });

  mockPrinterHandler.disconnectPrinter();
  expect(await apiClient.getPrinterStatus()).toEqual<PrinterStatus>({
    connected: false,
  });
});

test('print job status', async () => {
  expect(await apiClient.getPrintJobStatus({ jobId: 1 })).toEqual(
    err(expect.any(Error))
  );

  mockPrinterHandler.setJobStatus(1, { outcome: 'in-progress' });
  expect(await apiClient.getPrintJobStatus({ jobId: 1 })).toEqual(
    ok({ outcome: 'in-progress' })
  );

  mockPrinterHandler.setJobStatus(1, {
    outcome: 'failed',
    reason: 'Unable to send data to printer.',
  });
  expect(await apiClient.getPrintJobStatus({ jobId: 1 })).toEqual(
    ok({ outcome: 'failed', reason: 'Unable to send data to printer.' })
  );
});

test('printing ballots', async () => {
  const electionDefinition = getMockMultiLanguageElectionDefinition(
    electionGeneralDefinition,
    ['en', 'zh-Hans']
  );
  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await configureMachine(
    mockUsbDrive,
    electionDefinition,
    electionGeneralFixtures.uiStrings
  );

  await expectElectionState({ ballotsPrintedCount: 0 });

  // vote a ballot in English
  const mockVotes = generateMockVotes(electionDefinition.election);
  mockCardlessVoterAuth('english-session');
  await apiClient.printBallot({
    precinctId: '21',
    ballotStyleId: electionDefinition.election.ballotStyles.find((bs) =>
      bs.languages.includes('en')
    )!.id,
    votes: mockVotes,
    languageCode: 'en',
  });

  await expectElectionState({ ballotsPrintedCount: 1 });
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.BallotPrintComplete,
    expect.objectContaining({
      message: 'Ballot printed',
      disposition: 'success',
    })
  );
  await expect(mockPrinterHandler.getLastPrintPath()).toMatchPdfSnapshot({
    customSnapshotIdentifier: 'english-ballot',
    failureThreshold: 0.0001,
  });

  // vote a ballot in Chinese
  mockCardlessVoterAuth('chinese-session');
  await apiClient.printBallot({
    precinctId: '21',
    ballotStyleId: electionDefinition.election.ballotStyles.find((bs) =>
      bs.languages.includes('zh-Hans')
    )!.id,
    votes: mockVotes,
    languageCode: 'zh-Hans',
  });

  await expectElectionState({ ballotsPrintedCount: 2 });
  await expect(mockPrinterHandler.getLastPrintPath()).toMatchPdfSnapshot({
    customSnapshotIdentifier: 'chinese-ballot',
    failureThreshold: 0.001,
  });
});

test('nonpartisan closed primary ballot is labelled correctly', async () => {
  const baseElection = electionTwoPartyPrimaryFixtures.readElection();

  const ballotStyle: BallotStyle = {
    ...find(baseElection.ballotStyles, (bs) => bs.languages[0] === 'en'),
    partyId: undefined,
  };

  const election: Election = {
    ...baseElection,
    ballotStyles: [ballotStyle],
    primaryType: 'closed',
  };

  const electionData = Buffer.from(JSON.stringify(election));

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await configureMachine(mockUsbDrive, {
    ballotHash: 'cafef00d',
    election,
    electionData,
  });

  mockCardlessVoterAuth('session1');

  await apiClient.printBallot({
    precinctId: ballotStyle.precincts[0]!,
    ballotStyleId: ballotStyle.id,
    votes: generateMockVotes(election),
    languageCode: 'en',
  });

  await expect(mockPrinterHandler.getLastPrintPath()).toMatchPdfSnapshot({
    customSnapshotIdentifier: 'nonpartisan-primary-ballot',
  });
});

test('a ballot that fails to print does not increment the printed count', async () => {
  const clearJobQueue = vi.spyOn(mockPrinterHandler.printer, 'clearJobQueue');
  const electionDefinition = electionGeneralDefinition;
  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await configureMachine(
    mockUsbDrive,
    electionDefinition,
    electionGeneralFixtures.uiStrings
  );

  await expectElectionState({ ballotsPrintedCount: 0 });

  mockCardlessVoterAuth();
  const jobId = await apiClient.printBallot({
    precinctId: '21',
    ballotStyleId: electionDefinition.election.ballotStyles[0]!.id,
    votes: generateMockVotes(electionDefinition.election),
    languageCode: 'en',
  });
  mockPrinterHandler.setJobStatus(jobId, {
    outcome: 'failed',
    reason: 'Unable to send data to printer.',
  });

  await vi.waitFor(() => {
    expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
      LogEventId.BallotPrintComplete,
      expect.objectContaining({
        message: 'Ballot failed to print',
        disposition: 'failure',
        reason: 'Unable to send data to printer.',
      })
    );
  }, PRINT_SETTLEMENT_WAIT_OPTIONS);
  expect(clearJobQueue).toHaveBeenCalled();
  await expectElectionState({ ballotsPrintedCount: 0 });
});

test('repeat print requests in one voter session print a single ballot', async () => {
  const electionDefinition = electionGeneralDefinition;
  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await configureMachine(
    mockUsbDrive,
    electionDefinition,
    electionGeneralFixtures.uiStrings
  );
  const printProps = {
    precinctId: '21',
    ballotStyleId: electionDefinition.election.ballotStyles[0]!.id,
    votes: generateMockVotes(electionDefinition.election),
    languageCode: 'en',
  } as const;

  mockCardlessVoterAuth('session-1');
  const [jobId, concurrentJobId] = await Promise.all([
    apiClient.printBallot(printProps),
    apiClient.printBallot(printProps),
  ]);
  expect(concurrentJobId).toEqual(jobId);

  vi.mocked(mockAuth.getAuthStatus).mockResolvedValue({
    status: 'logged_in',
    user: mockPollWorkerUser({
      electionKey: constructElectionKey(electionDefinition.election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
    cardlessVoterUser: mockCardlessVoterUser({ sessionId: 'session-1' }),
  });
  expect(await apiClient.printBallot(printProps)).toEqual(jobId);
  expect(mockPrinterHandler.getPrintJobHistory()).toHaveLength(1);
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.BallotPrintRequest,
    expect.objectContaining({
      message: 'Ignoring repeat ballot print request for this voter session',
    })
  );

  mockCardlessVoterAuth('session-2');
  expect(await apiClient.printBallot(printProps)).not.toEqual(jobId);
  expect(mockPrinterHandler.getPrintJobHistory()).toHaveLength(2);
});

test('printing a ballot requires a cardless voter session', async () => {
  const electionDefinition = electionGeneralDefinition;
  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await configureMachine(
    mockUsbDrive,
    electionDefinition,
    electionGeneralFixtures.uiStrings
  );

  for (const mockAuthWithoutVoterSession of [
    () => mockPollWorkerAuth(electionDefinition),
    mockNoCard,
  ]) {
    mockAuthWithoutVoterSession();
    await suppressingConsoleOutput(() =>
      expect(
        apiClient.printBallot({
          precinctId: '21',
          ballotStyleId: electionDefinition.election.ballotStyles[0]!.id,
          votes: generateMockVotes(electionDefinition.election),
          languageCode: 'en',
        })
      ).rejects.toThrow()
    );
  }
  expect(mockPrinterHandler.getPrintJobHistory()).toHaveLength(0);
});

test('printing a blank ballot prints the pre-rendered base ballot PDF', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();

  const mockBallotPdfData = 'mock-blank-ballot-pdf-data';
  const mockBallotPdfBase64 = Buffer.from(mockBallotPdfData).toString('base64');

  const ballots: EncodedBallotEntry[] = [
    {
      ballotStyleId: '1',
      precinctId: '23',
      ballotType: BallotType.Precinct,
      ballotMode: 'test', // Machine defaults to test mode
      encodedBallot: mockBallotPdfBase64,
    },
  ];

  mockElectionManagerAuth(electionDefinition);
  mockUsbDrive.insertUsbDrive(
    await mockElectionPackageFileTree({
      electionDefinition,
      systemSettings: {
        ...safeParseJson(
          systemSettings.asText(),
          SystemSettingsSchema
        ).unsafeUnwrap(),
        allowPrintingBlankBallotsFromVxMark: true,
      },
      ballots,
    })
  );
  (await apiClient.configureElectionPackageFromUsb()).unsafeUnwrap();
  mockUsbDrive.removeUsbDrive();
  mockNoCard();

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await expectElectionState({ ballotsPrintedCount: 0 });

  await apiClient.printBlankBallot({
    ballotStyleId: '1',
    precinctId: '23',
  });

  await expectElectionState({ ballotsPrintedCount: 1 });

  // The printed data should be the decoded base ballot PDF, unmodified (no
  // mark overlay applied).
  const printedData = readFileSync(
    assertDefined(mockPrinterHandler.getLastPrintPath())
  );
  expect(printedData.toString('utf-8')).toEqual(mockBallotPdfData);

  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.BallotPrintRequest,
    expect.objectContaining({
      message: 'Printing a blank ballot',
      ballotStyleId: '1',
      precinctId: '23',
    })
  );
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.BallotPrintComplete,
    expect.objectContaining({
      message: 'Blank ballot printed',
      disposition: 'success',
      ballotStyleId: '1',
      precinctId: '23',
    })
  );
});

test('a blank ballot that fails to print is logged as a failure', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();

  const ballots: EncodedBallotEntry[] = [
    {
      ballotStyleId: '1',
      precinctId: '23',
      ballotType: BallotType.Precinct,
      ballotMode: 'test',
      encodedBallot: Buffer.from('mock-blank-ballot-pdf-data').toString(
        'base64'
      ),
    },
  ];

  await configureStoreForTest(workspace.store, {
    electionDefinition,
    systemSettings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      allowPrintingBlankBallotsFromVxMark: true,
    },
    ballots,
    electionPackageHash: 'test-hash',
  });
  mockNoCard();

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await expectElectionState({ ballotsPrintedCount: 0 });

  const jobId = await apiClient.printBlankBallot({
    ballotStyleId: '1',
    precinctId: '23',
  });
  mockPrinterHandler.setJobStatus(jobId, {
    outcome: 'failed',
    reason: 'Unable to send data to printer.',
  });

  await vi.waitFor(() => {
    expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
      LogEventId.BallotPrintComplete,
      expect.objectContaining({
        message: 'Blank ballot failed to print',
        disposition: 'failure',
        ballotStyleId: '1',
        precinctId: '23',
        reason: 'Unable to send data to printer.',
      })
    );
  }, PRINT_SETTLEMENT_WAIT_OPTIONS);
  await expectElectionState({ ballotsPrintedCount: 0 });
});

test('printing a blank ballot throws when no ballot PDF is available', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  await configureMachine(mockUsbDrive, electionDefinition, undefined, {
    allowPrintingBlankBallotsFromVxMark: true,
  });
  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);

  await suppressingConsoleOutput(async () => {
    await expect(
      apiClient.printBlankBallot({
        ballotStyleId: '1',
        precinctId: '23',
      })
    ).rejects.toThrow('No ballot PDF found');
  });

  // The request is logged, but the completion is not, since printing failed.
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.BallotPrintRequest,
    expect.objectContaining({ message: 'Printing a blank ballot' })
  );
  expect(logger.logAsCurrentRole).not.toHaveBeenCalledWith(
    LogEventId.BallotPrintComplete,
    expect.anything()
  );
});

test('printing a blank ballot throws when the setting is not enabled', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  await configureMachine(mockUsbDrive, electionDefinition);
  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);

  await suppressingConsoleOutput(async () => {
    await expect(
      apiClient.printBlankBallot({
        ballotStyleId: '1',
        precinctId: '23',
      })
    ).rejects.toThrow('Printing blank ballots from VxMark is not enabled');
  });
});

test('getAccessibleControllerConnected', async () => {
  const isAccessibleControllerAttachedMock = vi.mocked(
    isAccessibleControllerAttached
  );

  isAccessibleControllerAttachedMock.mockReturnValue(true);
  expect(await apiClient.getAccessibleControllerConnected()).toEqual(true);

  isAccessibleControllerAttachedMock.mockReturnValue(false);
  expect(await apiClient.getAccessibleControllerConnected()).toEqual(false);
});

test('getPatInputConnected', async () => {
  const isPatInputAttachedMock = vi.mocked(isPatInputAttached);

  isPatInputAttachedMock.mockReturnValue(true);
  expect(await apiClient.getPatInputConnected()).toEqual(true);

  isPatInputAttachedMock.mockReturnValue(false);
  expect(await apiClient.getPatInputConnected()).toEqual(false);
});

test('getBarcodeConnected', async () => {
  // defaults to connected for ease in dev
  expect(await apiClient.getBarcodeConnected()).toEqual(true);
  mockBarcodeClient.setConnected(false);

  expect(await apiClient.getBarcodeConnected()).toEqual(false);
});

test('print calibration', async () => {
  expect(await apiClient.getPrintCalibration()).toEqual<PrintCalibration>({
    offsetMmX: 0,
    offsetMmY: 0,
  });

  await apiClient.setPrintCalibration({ offsetMmX: 1.5, offsetMmY: 0.5 });
  expect(await apiClient.getPrintCalibration()).toEqual<PrintCalibration>({
    offsetMmX: 1.5,
    offsetMmY: 0.5,
  });
});

test('playSound() uses configured audio player', async () => {
  const mockAudioPlayer = getMockAudioPlayer();
  const mockPlay = vi.spyOn(mockAudioPlayer, 'play');

  const app = createApp({ audioPlayer: mockAudioPlayer });
  server = app.server;

  await app.apiClient.playSound({ name: 'alarm' });
  expect(mockPlay).toHaveBeenCalledWith('alarm');
});

test('playSound does nothing when audio player is not present', async () => {
  // The default createApp() does not include an audio player
  await expect(apiClient.playSound({ name: 'alarm' })).resolves.toBeUndefined();
});

test('printTestDeck throws when no test deck PDF is generated', async () => {
  // `createSummaryBallotTestDeck` is mocked to resolve undefined.
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  await configureMachine(mockUsbDrive, electionDefinition);
  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);

  mockElectionManagerAuth(electionDefinition);
  await suppressingConsoleOutput(async () => {
    await expect(apiClient.printTestDeck({})).rejects.toThrow();
  });

  // Nothing should have been printed.
  expect(mockPrinterHandler.getPrintJobHistory()).toHaveLength(0);

  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.PrinterPrintRequest,
    expect.objectContaining({
      message: 'No test deck PDF was generated',
      disposition: 'failure',
    })
  );
});

test('a print job that settles after a count reset does not count itself', async () => {
  const electionDefinition = getMockMultiLanguageElectionDefinition(
    electionGeneralDefinition,
    ['en', 'zh-Hans']
  );
  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await configureMachine(
    mockUsbDrive,
    electionDefinition,
    electionGeneralFixtures.uiStrings
  );

  // A ballot is still in flight...
  mockCardlessVoterAuth();
  const jobId = await apiClient.printBallot({
    precinctId: '21',
    ballotStyleId: electionDefinition.election.ballotStyles.find((bs) =>
      bs.languages.includes('en')
    )!.id,
    votes: generateMockVotes(electionDefinition.election),
    languageCode: 'en',
  });
  mockPrinterHandler.setJobStatus(jobId, { outcome: 'in-progress' });

  // ...when a poll worker reconfigures the machine, resetting the count.
  const place = assertDefined(electionDefinition.election.pollingPlaces?.[0]);
  await apiClient.setPollingPlaceId({ id: place.id });
  await expectElectionState({ ballotsPrintedCount: 0 });

  // The job belongs to the previous configuration, so it must not count
  // itself into the fresh tally, though it is still logged.
  mockPrinterHandler.setJobStatus(jobId, { outcome: 'sent-to-printer' });
  await vi.waitFor(() => {
    expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
      LogEventId.BallotPrintComplete,
      expect.objectContaining({ disposition: 'success' })
    );
  }, PRINT_SETTLEMENT_WAIT_OPTIONS);
  await expectElectionState({ ballotsPrintedCount: 0 });
});
