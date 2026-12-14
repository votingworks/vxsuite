import { mockElectionPackageFileTree } from '@votingworks/backend/test-utils';
import { err } from '@votingworks/basics';
import {
  electionFamousNames2021Fixtures,
  electionGridLayoutNewHampshireTestBallotFixtures,
  readElectionGeneralDefinition,
  readElectionTwoPartyPrimaryDefinition,
} from '@votingworks/fixtures';
import { vxFamousNamesFixtures } from '@votingworks/hmpb/fixtures';
import { LogEventId } from '@votingworks/logging';
import {
  asStoredElectionDefinition,
  createElectionDefinition,
  createElectionDefinitionCdf,
  suppressingConsoleOutput,
} from '@votingworks/test-utils';
import {
  AdjudicationReason,
  type AdjudicationReasonInfo,
  anyPollingPlace,
  type BallotMetadata,
  BallotType,
  DEV_MACHINE_ID,
  type InterpretedHmpbPage,
  type PageInterpretationWithFiles,
  type SheetOf,
  TEST_JURISDICTION,
} from '@votingworks/types';
import {
  BooleanEnvironmentVariableName,
  getFeatureFlagMock,
} from '@votingworks/utils';
import { randomUUID as uuid } from 'node:crypto';
import { beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { mockElectionManagerAuth } from '../test/helpers/auth.ts';
import { configureStore, withApp } from '../test/helpers/setup_app.ts';
import { generateHmpbFixture } from '../test/helpers/ballots.ts';

const electionGeneralDefinition = readElectionGeneralDefinition();
const electionGeneral = electionGeneralDefinition.election;
const electionTwoPartyPrimaryDefinition =
  readElectionTwoPartyPrimaryDefinition();

const featureFlagMock = getFeatureFlagMock();
vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

const jurisdiction = TEST_JURISDICTION;

// The famous names fixture defines polling places, including a single absentee
// "Central Scanning" location (id 'central-scanning') covering all precincts.
const famousNamesDefinition =
  electionFamousNames2021Fixtures.readElectionDefinition();

let frontImagePath: string;
let backImagePath: string;
let sheet: SheetOf<PageInterpretationWithFiles>;

beforeAll(async () => {
  const hmpbFixture = await generateHmpbFixture();
  [frontImagePath, backImagePath] = hmpbFixture.sheet;
  sheet = (() => {
    const metadata: BallotMetadata = {
      ballotHash: vxFamousNamesFixtures.electionDefinition.ballotHash,
      ballotType: BallotType.Precinct,
      ballotStyleId: '12',
      precinctId: '23',
      isTestMode: false,
    };
    return [
      {
        imagePath: frontImagePath,
        interpretation: {
          type: 'InterpretedHmpbPage',
          metadata: {
            ...metadata,
            pageNumber: 1,
          },
          votes: {},
          markInfo: {
            ballotSize: { width: 0, height: 0 },
            marks: [],
          },
          adjudicationInfo: {
            requiresAdjudication: false,
            enabledReasons: [],
            enabledReasonInfos: [],
            ignoredReasonInfos: [],
          },
          layout: {
            pageSize: { width: 0, height: 0 },
            metadata: {
              ...metadata,
              pageNumber: 1,
            },
            contests: [],
          },
        },
      },
      {
        imagePath: backImagePath,
        interpretation: {
          type: 'InterpretedHmpbPage',
          metadata: {
            ...metadata,
            pageNumber: 2,
          },
          votes: {},
          markInfo: {
            ballotSize: { width: 0, height: 0 },
            marks: [],
          },
          adjudicationInfo: {
            requiresAdjudication: false,
            enabledReasons: [],
            enabledReasonInfos: [],
            ignoredReasonInfos: [],
          },
          layout: {
            pageSize: { width: 0, height: 0 },
            metadata: {
              ...metadata,
              pageNumber: 2,
            },
            contests: [],
          },
        },
      },
    ];
  })();
});

beforeEach(() => {
  vi.clearAllMocks();
  featureFlagMock.resetFeatureFlags();
});

test('getElectionDefinition', async () => {
  const electionDefinition = electionTwoPartyPrimaryDefinition;
  const electionPackageHash = 'test-election-package-hash';
  await withApp(async ({ apiClient, store }) => {
    expect(await apiClient.getElectionRecord()).toEqual(null);

    await configureStore(store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash,
      pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
    });

    expect(await apiClient.getElectionRecord()).toEqual({
      electionDefinition: asStoredElectionDefinition(electionDefinition),
      electionPackageHash,
    });

    await apiClient.unconfigure();
    expect(await apiClient.getElectionRecord()).toEqual(null);
  });
});

test('unconfigure', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();

  await withApp(async ({ apiClient, auth, store, logger }) => {
    await configureStore(store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
    });
    mockElectionManagerAuth(auth, electionDefinition);
    await apiClient.setTestMode({ testMode: false });

    const batchId = store.addBatch();
    store.addSheet(uuid(), batchId, sheet);
    store.finishBatch(batchId);
    expect(store.getBallotsCounted()).toEqual(1);

    await suppressingConsoleOutput(async () => {
      await expect(apiClient.unconfigure()).rejects.toThrow();
    });
    expect(store.getBallotsCounted()).toEqual(1);

    // should succeed once we mock a backup
    store.setScannerBackedUp();
    await apiClient.unconfigure();
    expect(store.getBallotsCounted()).toEqual(0);
    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.ElectionUnconfigured,
      'election_manager',
      {
        disposition: 'success',
        message:
          'User successfully unconfigured the machine to remove the current election and all current ballot data.',
      }
    );
  });
});

test('a failed CVR export does not count as a backup', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();

  await withApp(async ({ apiClient, auth, store, mockUsbDrive }) => {
    await configureStore(store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
    });
    mockElectionManagerAuth(auth, electionDefinition);
    await apiClient.setTestMode({ testMode: false });
    const batchId = store.addBatch();
    store.addSheet(uuid(), batchId, sheet);
    store.finishBatch(batchId);

    mockUsbDrive.removeUsbDrive();
    expect(await apiClient.exportCastVoteRecordsToUsbDrive()).toEqual(
      err({ type: 'missing-usb-drive' })
    );
    expect((await apiClient.getStatus()).canUnconfigure).toEqual(false);
  });
});

test('unconfigure w/ ignoreBackupRequirement', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();

  await withApp(async ({ apiClient, auth, store }) => {
    await configureStore(store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
    });
    mockElectionManagerAuth(auth, electionDefinition);
    await apiClient.setTestMode({ testMode: false });

    const batchId = store.addBatch();
    store.addSheet(uuid(), batchId, sheet);
    store.finishBatch(batchId);
    expect(store.getBallotsCounted()).toEqual(1);

    await apiClient.unconfigure({
      ignoreBackupRequirement: true,
    });
    expect(store.getBallotsCounted()).toEqual(0);
  });
});

test('retrySendBatchToAdmin clears a batch send failure', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();

  await withApp(async ({ apiClient, store }) => {
    await configureStore(store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
    });

    const batchId = store.addBatch();
    store.addSheet(uuid(), batchId, sheet);
    store.finishBatch(batchId);
    store.setBatchSendToAdminError(batchId, 'sending failed');
    expect(store.getBatch(batchId).sendToAdminError).toEqual('sending failed');
    // A failed batch is skipped by the send queue
    expect(store.getNextBatchToSendToAdmin()).toBeUndefined();

    await apiClient.retrySendBatchToAdmin({ batchId });
    expect(store.getBatch(batchId).sendToAdminError).toBeUndefined();
    expect(store.getNextBatchToSendToAdmin()?.id).toEqual(batchId);
  });
});

test('resendBatchToAdmin queues a sent batch to be sent again', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();

  await withApp(async ({ apiClient, store }) => {
    await configureStore(store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
    });

    const batchId = store.addBatch();
    store.addSheet(uuid(), batchId, sheet);
    store.finishBatch(batchId);
    store.setBatchSentToAdmin(batchId);
    expect(store.getNextBatchToSendToAdmin()).toBeUndefined();

    store.markBatchesRemovedFromAdmin([], Date.now() + 5_000);
    expect(store.getBatch(batchId).removedFromAdminAt).toBeDefined();

    await apiClient.resendBatchToAdmin({ batchId });
    expect(store.getNextBatchToSendToAdmin()?.id).toEqual(batchId);
    expect(store.getBatch(batchId)).toMatchObject({
      sentToAdminAt: undefined,
      removedFromAdminAt: undefined,
    });
  });
});

test('clearing scanning data', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();

  await withApp(async ({ apiClient, auth, store, logger }) => {
    await configureStore(store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
    });
    mockElectionManagerAuth(auth, electionDefinition);
    await apiClient.setTestMode({ testMode: false });

    const batchId = store.addBatch();
    store.addSheet(uuid(), batchId, sheet);
    store.finishBatch(batchId);
    expect(store.getBallotsCounted()).toEqual(1);

    await suppressingConsoleOutput(async () => {
      await expect(apiClient.clearBallotData()).rejects.toThrow();
    });
    expect(store.getBallotsCounted()).toEqual(1);

    // should succeed once we mock a backup
    store.setScannerBackedUp();
    await apiClient.clearBallotData();
    expect(store.getBallotsCounted()).toEqual(0);
    const clearLogs = vi
      .mocked(logger.log)
      .mock.calls.filter(
        ([eventId]) =>
          eventId === LogEventId.ClearingBallotData ||
          eventId === LogEventId.ClearedBallotData
      );
    expect(clearLogs).toEqual([
      [
        LogEventId.ClearingBallotData,
        'election_manager',
        { message: 'Removing all ballot data...' },
      ],
      [
        LogEventId.ClearedBallotData,
        'election_manager',
        {
          disposition: 'success',
          message: 'Successfully cleared all ballot data.',
        },
      ],
      [
        LogEventId.ClearingBallotData,
        'election_manager',
        { message: 'Removing all ballot data...' },
      ],
      [
        LogEventId.ClearedBallotData,
        'election_manager',
        {
          disposition: 'success',
          message: 'Successfully cleared all ballot data.',
        },
      ],
    ]);
  });
});

test('getting / setting test mode', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();

  await withApp(async ({ apiClient, auth, store }) => {
    await configureStore(store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
    });

    expect(await apiClient.getTestMode()).toEqual(true);

    mockElectionManagerAuth(auth, electionDefinition);
    await apiClient.setTestMode({ testMode: false });
    expect(await apiClient.getTestMode()).toEqual(false);

    const batchId = store.addBatch();
    store.addSheet(uuid(), batchId, sheet);
    store.finishBatch(batchId);
    expect(store.getBallotsCounted()).toEqual(1);

    // setting test mode should also clear ballot data
    await apiClient.setTestMode({ testMode: true });
    expect(await apiClient.getTestMode()).toEqual(true);
    expect(store.getBallotsCounted()).toEqual(0);
  });
});

test('getDiscardedBatches and dismissDiscardedBatches', async () => {
  await withApp(async ({ apiClient, workspace, store, logger }) => {
    expect(await apiClient.getDiscardedBatches()).toEqual(null);

    await configureStore(store, {
      electionDefinition: famousNamesDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      pollingPlaceId: anyPollingPlace(famousNamesDefinition.election).id,
    });
    const batchId = store.addBatch();
    store.addSheet(uuid(), batchId, sheet);
    workspace.cleanupIncompleteBatches();

    expect(await apiClient.getDiscardedBatches()).toEqual({
      batchCount: 1,
      sheetCount: 1,
    });

    await apiClient.dismissDiscardedBatches();
    expect(await apiClient.getDiscardedBatches()).toEqual(null);

    store.addBatch();
    workspace.cleanupIncompleteBatches();
    expect(await apiClient.getDiscardedBatches()).toEqual(null);

    store.addSheet(uuid(), store.addBatch(), sheet);
    workspace.cleanupIncompleteBatches();
    expect(await apiClient.getDiscardedBatches()).not.toEqual(null);
    await apiClient.clearBallotData();
    expect(await apiClient.getDiscardedBatches()).toEqual(null);
    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.IncompleteBatchesDiscarded,
      expect.anything(),
      expect.objectContaining({
        message:
          'User dismissed the notice about discarded incomplete batches.',
      })
    );
  });
});

test('usbDrive', async () => {
  await withApp(async ({ apiClient, mockUsbDrive }) => {
    const { usbDrive } = mockUsbDrive;

    usbDrive.status.expectCallWith().resolves({ status: 'no_drive' });
    expect(await apiClient.getUsbDriveStatus()).toEqual({
      status: 'no_drive',
    });

    usbDrive.eject.expectCallWith().resolves();
    await apiClient.ejectUsbDrive();
  });
});

test('uses machine config from env', async () => {
  const originalEnv = process.env;
  process.env = {
    ...originalEnv,
    VX_MACHINE_ID: 'test-machine-id',
    VX_CODE_VERSION: 'test-code-version',
  };

  await withApp(async ({ apiClient }) => {
    expect(await apiClient.getMachineConfig()).toEqual({
      machineId: 'test-machine-id',
      codeVersion: 'test-code-version',
    });
  });

  process.env = originalEnv;
});

test('uses default machine config if not set', async () => {
  await withApp(async ({ apiClient }) => {
    expect(await apiClient.getMachineConfig()).toEqual({
      machineId: DEV_MACHINE_ID,
      codeVersion: 'dev',
    });
  });
});

test('getNetworkStatus reports networking disabled by default', async () => {
  await withApp(async ({ apiClient }) => {
    expect(await apiClient.getNetworkStatus()).toEqual({
      isEnabled: false,
      connection: { status: 'offline' },
    });
  });
});

test('getNetworkStatus reports the connection info from the store when networking is enabled', async () => {
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.ENABLE_CENTRAL_SCAN_NETWORKING
  );
  await withApp(async ({ apiClient, store }) => {
    store.setNetworkConnectionInfo({
      status: 'online-host-detected',
      hostMachineId: '0002',
      hostAddress: 'http://169.254.10.20:3002',
    });
    expect(await apiClient.getNetworkStatus()).toEqual({
      isEnabled: true,
      connection: {
        status: 'online-host-detected',
        hostMachineId: '0002',
        hostAddress: 'http://169.254.10.20:3002',
      },
    });
  });
});

test('configure with CDF election', async () => {
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_ELECTION_PACKAGE_AUTHENTICATION
  );

  await withApp(async ({ apiClient, auth, mockUsbDrive, logger }) => {
    const cdfElectionDefinition = createElectionDefinitionCdf(electionGeneral);
    mockElectionManagerAuth(auth, cdfElectionDefinition);
    mockUsbDrive.insertUsbDrive(
      await mockElectionPackageFileTree({
        electionDefinition: cdfElectionDefinition,
      })
    );

    (await apiClient.configureFromElectionPackageOnUsbDrive()).unsafeUnwrap();

    const electionRecord = await apiClient.getElectionRecord();
    expect(electionRecord?.electionDefinition.election.id).toEqual(
      electionGeneral.id
    );
    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.ElectionConfigured,
      'election_manager',
      {
        disposition: 'success',
        ballotHash: cdfElectionDefinition.ballotHash,
        message: expect.any(String),
      }
    );

    // Ensure loading auth election key from db works
    expect(await apiClient.getAuthStatus()).toMatchObject({
      status: 'logged_in',
    });
  });
});

test('get/set polling place id', async () => {
  await withApp(async ({ apiClient, auth, store, logger }) => {
    mockElectionManagerAuth(auth, famousNamesDefinition);
    await configureStore(store, {
      electionDefinition: famousNamesDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
    });

    // No polling place selected initially (configureStore does not
    // auto-select; only the configure-from-USB API does).
    expect(await apiClient.getPollingPlaceId()).toEqual(null);

    await apiClient.setPollingPlaceId({ id: 'central-scanning' });
    expect(await apiClient.getPollingPlaceId()).toEqual('central-scanning');
    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.PollingPlaceChanged,
      'election_manager',
      {
        disposition: 'success',
        message: expect.stringContaining('Central Scanning'),
      }
    );

    // Setting an unknown polling place id throws.
    await suppressingConsoleOutput(async () => {
      await expect(
        apiClient.setPollingPlaceId({ id: 'nonexistent' })
      ).rejects.toThrow();
    });

    // Cannot change the polling place once scanning has begun.
    store.addBatch();
    await suppressingConsoleOutput(async () => {
      await expect(
        apiClient.setPollingPlaceId({ id: 'central-scanning' })
      ).rejects.toThrow(
        'Attempt to change polling place after scanning has begun'
      );
    });
  });
});

test('configure auto-selects the single absentee polling place', async () => {
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_ELECTION_PACKAGE_AUTHENTICATION
  );

  await withApp(async ({ apiClient, auth, mockUsbDrive }) => {
    mockElectionManagerAuth(auth, famousNamesDefinition);
    mockUsbDrive.insertUsbDrive(
      await mockElectionPackageFileTree({
        electionDefinition: famousNamesDefinition,
      })
    );

    (await apiClient.configureFromElectionPackageOnUsbDrive()).unsafeUnwrap();

    expect(await apiClient.getPollingPlaceId()).toEqual('central-scanning');
  });
});

test('configure does not auto-select when there are multiple absentee polling places', async () => {
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_ELECTION_PACKAGE_AUTHENTICATION
  );

  const electionDefinition = createElectionDefinition({
    ...famousNamesDefinition.election,
    pollingPlaces: [
      ...(famousNamesDefinition.election.pollingPlaces ?? []),
      {
        id: 'central-scanning-2',
        name: 'Central Scanning 2',
        precincts: { '20': { type: 'whole' } },
        type: 'absentee',
      },
    ],
  });

  await withApp(async ({ apiClient, auth, mockUsbDrive }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    mockUsbDrive.insertUsbDrive(
      await mockElectionPackageFileTree({ electionDefinition })
    );

    (await apiClient.configureFromElectionPackageOnUsbDrive()).unsafeUnwrap();

    expect(await apiClient.getPollingPlaceId()).toEqual(null);
  });
});

test('configure does not auto-select when there are no absentee polling places', async () => {
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_ELECTION_PACKAGE_AUTHENTICATION
  );

  // The two-party primary fixture has no absentee polling places.
  const electionDefinition = electionTwoPartyPrimaryDefinition;

  await withApp(async ({ apiClient, auth, mockUsbDrive }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    mockUsbDrive.insertUsbDrive(
      await mockElectionPackageFileTree({ electionDefinition })
    );

    (await apiClient.configureFromElectionPackageOnUsbDrive()).unsafeUnwrap();

    expect(await apiClient.getPollingPlaceId()).toEqual(null);
  });
});

test('configure with invalid file', async () => {
  // Skip signature authentication so the election key mismatch is reached.
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_ELECTION_PACKAGE_AUTHENTICATION
  );
  await withApp(async ({ apiClient, auth, mockUsbDrive, logger }) => {
    mockElectionManagerAuth(auth, electionGeneralDefinition);
    mockUsbDrive.insertUsbDrive(
      await mockElectionPackageFileTree({
        electionDefinition: electionTwoPartyPrimaryDefinition,
      })
    );

    expect(await apiClient.configureFromElectionPackageOnUsbDrive()).toEqual(
      err({ type: 'election_key_mismatch' })
    );
    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.ElectionConfigured,
      'election_manager',
      expect.objectContaining({
        disposition: 'failure',
      })
    );
  });
});

test('getSheetForReview returns interpretation and image data for uninterpretable sheets', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();

  await withApp(async ({ apiClient, store, workspace }) => {
    await configureStore(store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
    });

    const batchId = workspace.store.addBatch();
    const sheetId = uuid();
    workspace.store.addSheet(
      sheetId,
      batchId,
      [
        { imagePath: frontImagePath, interpretation: { type: 'BlankPage' } },
        { imagePath: backImagePath, interpretation: { type: 'BlankPage' } },
      ],
      'batch-1_0_0001'
    );
    workspace.store.finishBatch(batchId);

    const result = await apiClient.getSheetForReview({ sheetId });
    expect(result.sheetInterpretation).toEqual({
      type: 'InvalidSheet',
      reason: { type: 'unknown' },
    });
    expect(result.ballotAuditId).toEqual('batch-1_0_0001');

    const [frontImage, backImage] = result.images;
    for (const image of [frontImage, backImage]) {
      expect(image).toMatchObject({
        imageUrl: expect.stringMatching(/^data:image\//),
        ballotBounds: {
          x: 0,
          y: 0,
          width: expect.any(Number),
          height: expect.any(Number),
        },
      });
    }
    expect(frontImage.layout).toBeUndefined();
    expect(backImage.layout).toBeUndefined();
  });
});

test('getSheetForReview returns interpretation, image data, and layouts for interpretable sheets', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();

  await withApp(async ({ apiClient, store, workspace }) => {
    await configureStore(store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
    });

    const batchId = workspace.store.addBatch();

    const metadata: BallotMetadata = {
      ballotHash: electionDefinition.ballotHash,
      ballotType: BallotType.Precinct,
      ballotStyleId: 'card-number-3',
      precinctId: 'town-id-00701-precinct-id-default',
      isTestMode: false,
    };
    function buildHmpbPage(
      pageNumber: number,
      reasonInfos: AdjudicationReasonInfo[] = []
    ): InterpretedHmpbPage {
      return {
        type: 'InterpretedHmpbPage',
        metadata: { ...metadata, pageNumber },
        markInfo: { ballotSize: { width: 1, height: 1 }, marks: [] },
        adjudicationInfo: {
          requiresAdjudication: reasonInfos.length > 0,
          enabledReasons: reasonInfos.map((r) => r.type),
          enabledReasonInfos: reasonInfos,
          ignoredReasonInfos: [],
        },
        votes: {},
        layout: {
          pageSize: { width: 1, height: 1 },
          metadata: { ...metadata, pageNumber },
          contests: [],
        },
      };
    }
    const overvoteReason: AdjudicationReasonInfo = {
      type: AdjudicationReason.Overvote,
      contestId: 'contest-id',
      expected: 1,
      optionIds: ['option-id', 'option-id-2'],
    };
    const frontPage = buildHmpbPage(1, [overvoteReason]);
    const backPage = buildHmpbPage(2);

    const sheetId = uuid();
    workspace.store.addSheet(sheetId, batchId, [
      { imagePath: frontImagePath, interpretation: frontPage },
      { imagePath: backImagePath, interpretation: backPage },
    ]);
    workspace.store.finishBatch(batchId);

    const result = await apiClient.getSheetForReview({ sheetId });
    expect(result.sheetInterpretation).toEqual({
      type: 'NeedsReviewSheet',
      reasons: [overvoteReason],
    });
    const [frontImage, backImage] = result.images;
    expect(frontImage.layout).toEqual(frontPage.layout);
    expect(backImage.layout).toEqual(backPage.layout);
  });
});

test('only election managers can change settings', async () => {
  await withApp(async ({ apiClient, store }) => {
    await configureStore(store, {
      electionDefinition: famousNamesDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
    });

    await suppressingConsoleOutput(async () => {
      await expect(apiClient.setTestMode({ testMode: false })).rejects.toThrow(
        'Only election managers can change settings'
      );
      await expect(
        apiClient.setPollingPlaceId({ id: 'central-scanning' })
      ).rejects.toThrow('Only election managers can change settings');
      await expect(
        apiClient.setIsImprintingEnabled({ isImprintingEnabled: false })
      ).rejects.toThrow('Only election managers can change settings');
      await expect(
        apiClient.setIsDoubleFeedEjectionEnabled({ isEnabled: false })
      ).rejects.toThrow('Only election managers can change settings');
    });
    expect(await apiClient.getTestMode()).toEqual(true);
    expect(await apiClient.getPollingPlaceId()).toEqual(null);
    expect(store.getIsImprintingEnabled()).toEqual(true);
    expect(store.getIsDoubleFeedEjectionEnabled()).toEqual(true);
  });
});
