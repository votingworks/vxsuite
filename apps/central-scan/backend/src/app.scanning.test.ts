import { getLifetimeSheetCountFilePath } from '@votingworks/backend';
import { assert, assertDefined, deferred, iter } from '@votingworks/basics';
import {
  electionFamousNames2021Fixtures,
  makeTemporaryPath,
} from '@votingworks/fixtures';
import { vxFamousNamesFixtures } from '@votingworks/hmpb/fixtures';
import { writeImageData } from '@votingworks/image-utils';
import { pdfToImages } from '@votingworks/image-utils/pdf';
import {
  AdjudicationReason,
  asSheet,
  type BatchInfo,
  DEFAULT_SYSTEM_SETTINGS,
  type PageInterpretation,
  TEST_JURISDICTION,
} from '@votingworks/types';
import {
  type BooleanEnvironmentVariableName,
  getFeatureFlagMock,
} from '@votingworks/utils';
import { LogEventId, type Logger } from '@votingworks/logging';
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { beforeEach, expect, test, vi } from 'vitest';
import { mockElectionManagerAuth } from '../test/helpers/auth.ts';
import { generateBmdBallotFixture } from '../test/helpers/ballots.ts';
import {
  configureStore,
  waitForStatus,
  withApp,
} from '../test/helpers/setup_app.ts';
import type { ScannedSheetInfo } from './batch_scanner.ts';

const jurisdiction = TEST_JURISDICTION;

const ANY_BALLOT_IMAGE = {
  imageUrl: expect.stringMatching(/^data:image\//),
  ballotBounds: {
    x: 0,
    y: 0,
    width: expect.any(Number),
    height: expect.any(Number),
  },
} as const;

vi.setConfig({ testTimeout: 20000 });

const featureFlagMock = getFeatureFlagMock();

vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

beforeEach(() => {
  featureFlagMock.resetFeatureFlags();
});

function hasLoggedMachineEvent(logger: Logger, eventType: string): boolean {
  return vi
    .mocked(logger.log)
    .mock.calls.some(
      ([eventId, , logData]) =>
        eventId === LogEventId.ScannerEvent &&
        logData?.message === `Event: ${eventType}`
    );
}

test('getStatus includes lifetime sheet count', async () => {
  await withApp(async ({ apiClient, workspace }) => {
    await writeFile(
      getLifetimeSheetCountFilePath({ devRoot: workspace.path }),
      '42\n'
    );
    expect((await apiClient.getStatus()).lifetimeSheetsCounted).toEqual(42);
  });
});

test('getStatus defaults lifetime sheet count to 0 when it cannot be read', async () => {
  await withApp(async ({ apiClient, workspace }) => {
    await writeFile(
      getLifetimeSheetCountFilePath({ devRoot: workspace.path }),
      'not a number\n'
    );
    expect((await apiClient.getStatus()).lifetimeSheetsCounted).toEqual(0);
  });
});

test('scanBatch with multiple sheets', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  const scannedBallot: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[0],
    backPath: bmdFixture.sheet[1],
  };
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    const incrementLifetimeSheetCount = vi
      .spyOn(workspace.lifetimeSheetCounter, 'increment')
      .mockResolvedValue();
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    // The scanned ballot is for precinct '23', which is covered by
    // '23-polling-place', so all sheets are accepted.
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    scanner
      .withNextScannerSession()
      .sheet(scannedBallot)
      .sheet(scannedBallot)
      .sheet(scannedBallot)
      .end();

    const clearDiscardedBatches = vi.spyOn(workspace, 'clearDiscardedBatches');
    await apiClient.scanBatch();
    expect(clearDiscardedBatches).toHaveBeenCalled();
    const pausedStatus = await waitForStatus(apiClient, {
      state: 'paused',
      pauseReason: { type: 'tray-empty' },
    });
    expect(pausedStatus.batches[0]).toEqual<BatchInfo>({
      id: expect.any(String),
      batchNumber: 1,
      label: 'Batch 1',
      count: 3,
      startedAt: expect.any(String),
      endedAt: undefined,
      pollingPlaceId: '23-polling-place',
    });
    expect(incrementLifetimeSheetCount).toHaveBeenCalledTimes(3);

    await apiClient.saveBatch();
    const status = await apiClient.getStatus();
    expect(status.state).toEqual('idle');
    expect(status.canUnconfigure).toEqual(true);
    expect(status.batches.length).toEqual(1);
    expect(status.batches[0]).toEqual<BatchInfo>({
      id: expect.any(String),
      batchNumber: 1,
      label: 'Batch 1',
      count: 3,
      startedAt: expect.any(String),
      endedAt: expect.any(String),
      pollingPlaceId: '23-polling-place',
    });
  });
});

test('scanBatch with in-memory sheet images', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  const [front, back] = await Promise.all(
    bmdFixture.sheet.map((path) => readFile(path))
  );
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    scanner
      .withNextScannerSession()
      .sheet({ images: [{ encoded: front! }, { encoded: back! }] })
      .end();

    await apiClient.scanBatch();
    const pausedStatus = await waitForStatus(apiClient, {
      state: 'paused',
      pauseReason: { type: 'tray-empty' },
    });
    expect(pausedStatus.batches[0]?.count).toEqual(1);
    const [sheet] = workspace.store.forEachSheet();
    assert(sheet?.type === 'accepted');
    expect(sheet.interpretation[0].type).toEqual('InterpretedBmdPage');
  });
});

test('pausing while a sheet is staged scans it first; resuming continues the batch', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  const scannedBallot: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[0],
    backPath: bmdFixture.sheet[1],
  };
  await withApp(async ({ auth, apiClient, scanner, workspace, logger }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    const thirdSheetStaged = deferred<void>();
    const scannerHoldingThirdSheet = deferred<void>();
    scanner
      .withNextScannerSession()
      .sheet(scannedBallot)
      .sheet(scannedBallot)
      .waitFor(thirdSheetStaged.promise, () =>
        scannerHoldingThirdSheet.resolve()
      )
      .sheet(scannedBallot)
      .end();

    await apiClient.scanBatch();
    await scannerHoldingThirdSheet.promise;
    expect((await apiClient.getStatus()).batches[0]!.count).toEqual(2);

    const pausing = apiClient.pauseBatch();
    await vi.waitFor(() => {
      expect(hasLoggedMachineEvent(logger, 'PAUSE_BATCH')).toEqual(true);
    });
    expect((await apiClient.getStatus()).state).toEqual('scanning');

    thirdSheetStaged.resolve();
    await pausing;
    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.ScannerEvent,
      'election_manager',
      expect.objectContaining({ message: 'Event: PAUSE_BATCH' })
    );
    const pausedStatus = await apiClient.getStatus();
    expect(pausedStatus).toMatchObject({
      state: 'paused',
      pauseReason: { type: 'manual' },
    });
    expect(pausedStatus.batches[0]!.count).toEqual(3);

    scanner.withNextScannerSession().end();
    await apiClient.resumeBatch();
    await waitForStatus(apiClient, {
      state: 'paused',
      pauseReason: { type: 'tray-empty' },
    });

    scanner.withNextScannerSession().sheet(scannedBallot).end();
    await apiClient.resumeBatch();
    const reloadedStatus = await waitForStatus(apiClient, {
      state: 'paused',
      pauseReason: { type: 'tray-empty' },
    });
    expect(reloadedStatus.batches[0]!.count).toEqual(4);

    await apiClient.saveBatch();
    const status = await apiClient.getStatus();
    expect(status.state).toEqual('idle');
    expect(status.batches[0]).toEqual(
      expect.objectContaining({ count: 4, endedAt: expect.any(String) })
    );
  });
});

test('pausing while the batch is starting pauses before scanning', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  const scannedBallot: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[0],
    backPath: bmdFixture.sheet[1],
  };
  await withApp(async ({ auth, apiClient, scanner, workspace, logger }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    const imprinterCheck = deferred<boolean>();
    vi.spyOn(scanner, 'isImprinterDetected').mockReturnValueOnce(
      imprinterCheck.promise
    );
    scanner
      .withNextScannerSession()
      .sheet(scannedBallot)
      .finishFeedingLeaves(0)
      .end();

    const starting = apiClient.scanBatch();
    await waitForStatus(apiClient, { state: 'scanning' });
    const pausing = apiClient.pauseBatch();
    await vi.waitFor(() => {
      expect(hasLoggedMachineEvent(logger, 'PAUSE_BATCH')).toEqual(true);
    });

    imprinterCheck.resolve(false);
    await Promise.all([starting, pausing]);
    const status = await apiClient.getStatus();
    expect(status).toMatchObject({
      state: 'paused',
      pauseReason: { type: 'manual', uncountedSheetCount: 0 },
    });
    expect(status.batches[0]!.count).toEqual(0);
  });
});

test('pausing while a sheet is being interpreted pauses after it', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  const scannedBallot: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[0],
    backPath: bmdFixture.sheet[1],
  };
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    const incrementLifetimeSheetCount = vi
      .spyOn(workspace.lifetimeSheetCounter, 'increment')
      .mockResolvedValue();
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    let pausing: Promise<void> | undefined;
    scanner
      .withNextScannerSession()
      .sheet(scannedBallot, () => {
        setImmediate(() => {
          pausing = apiClient.pauseBatch();
        });
      })
      .sheet(scannedBallot)
      .end();

    await apiClient.scanBatch();
    await vi.waitFor(() => expect(pausing).toBeDefined());
    await assertDefined(pausing);
    const status = await apiClient.getStatus();
    expect(status).toMatchObject({
      state: 'paused',
      pauseReason: { type: 'manual' },
    });
    expect(status.batches[0]!.count).toEqual(1);
    expect(incrementLifetimeSheetCount).toHaveBeenCalledOnce();
  });
});

test('pausing while a sheet that needs review is being interpreted stops for review', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: 'central-scanning' });

    let pausing: Promise<void> | undefined;
    scanner
      .withNextScannerSession()
      .sheet(
        { frontPath: bmdFixture.sheet[1], backPath: bmdFixture.sheet[1] },
        () => {
          setImmediate(() => {
            pausing = apiClient.pauseBatch();
          });
        }
      )
      .end();

    await apiClient.scanBatch();
    await vi.waitFor(() => expect(pausing).toBeDefined());
    await assertDefined(pausing);
    await waitForStatus(apiClient, {
      state: 'needsReview',
      isFromManualPause: true,
    });

    await apiClient.acceptSheet();
    expect(await apiClient.getStatus()).toMatchObject({
      state: 'paused',
      pauseReason: { type: 'review', isFromManualPause: true },
    });
  });
});

test('a manual pause counts the sheets the scanner already fed', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  const scannedBallot: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[0],
    backPath: bmdFixture.sheet[1],
  };
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    let pausing: Promise<void> | undefined;
    scanner
      .withNextScannerSession()
      .sheet(scannedBallot, () => {
        setImmediate(() => {
          pausing = apiClient.pauseBatch();
        });
      })
      .sheet(scannedBallot)
      .sheet(scannedBallot)
      .finishFeedingLeaves(1)
      .end();

    await apiClient.scanBatch();
    await vi.waitFor(() => expect(pausing).toBeDefined());
    await assertDefined(pausing);
    const status = await apiClient.getStatus();
    expect(status).toMatchObject({
      state: 'paused',
      pauseReason: { type: 'manual', uncountedSheetCount: 1 },
    });
    expect(status.batches[0]!.count).toEqual(3);
  });
});

test('a pause on the scanner pauses the batch like a manual pause', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  const scannedBallot: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[0],
    backPath: bmdFixture.sheet[1],
  };
  await withApp(async ({ auth, apiClient, scanner, workspace, logger }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    const session = scanner.withNextScannerSession();
    const nextSheetFed = deferred<void>();
    session
      .sheet(scannedBallot)
      .waitFor(nextSheetFed.promise, () => {
        session.pauseOnScanner();
        nextSheetFed.resolve();
      })
      .sheet(scannedBallot)
      .finishFeedingLeaves(0)
      .end();

    await apiClient.scanBatch();
    await vi.waitFor(async () => {
      expect(await apiClient.getStatus()).toMatchObject({
        state: 'paused',
        pauseReason: { type: 'manual', uncountedSheetCount: 0 },
      });
    });
    expect((await apiClient.getStatus()).batches[0]!.count).toEqual(2);
    expect(session.finishFeedingCalls).toContainEqual({
      dropLaterSheets: true,
    });
    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.ScannerEvent,
      'system',
      expect.objectContaining({ message: 'Event: SCANNER_PAUSED' }),
      expect.anything()
    );
  });
});

test('a pause on the scanner while the batch is already pausing changes nothing', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  const scannedBallot: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[0],
    backPath: bmdFixture.sheet[1],
  };
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    let pausing: Promise<void> | undefined;
    const session = scanner.withNextScannerSession();
    session
      .sheet(scannedBallot, () => {
        setImmediate(() => {
          pausing = apiClient.pauseBatch();
          session.pauseOnScanner();
        });
      })
      .sheet(scannedBallot)
      .finishFeedingLeaves(1)
      .end();

    await apiClient.scanBatch();
    await vi.waitFor(() => expect(pausing).toBeDefined());
    await assertDefined(pausing);
    session.pauseOnScanner();
    expect(await apiClient.getStatus()).toMatchObject({
      state: 'paused',
      pauseReason: { type: 'manual', uncountedSheetCount: 1 },
    });
  });
});

test('a manual pause reports a double feed the scanner stopped on while finishing', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  const scannedBallot: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[0],
    backPath: bmdFixture.sheet[1],
  };
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    let pausing: Promise<void> | undefined;
    scanner
      .withNextScannerSession()
      .sheet(scannedBallot, () => {
        setImmediate(() => {
          pausing = apiClient.pauseBatch();
        });
      })
      .finishFeedingLeaves(0, true)
      .end();

    await apiClient.scanBatch();
    await vi.waitFor(() => expect(pausing).toBeDefined());
    await assertDefined(pausing);
    expect(await apiClient.getStatus()).toMatchObject({
      state: 'paused',
      pauseReason: { type: 'double-feed' },
    });
  });
});

test('a manual pause queues for review a sheet the scanner fed before it', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: 'central-scanning' });

    let pausing: Promise<void> | undefined;
    scanner
      .withNextScannerSession()
      .sheet(
        { frontPath: bmdFixture.sheet[0], backPath: bmdFixture.sheet[1] },
        () => {
          setImmediate(() => {
            pausing = apiClient.pauseBatch();
          });
        }
      )
      // Invalid BMD ballot
      .sheet({ frontPath: bmdFixture.sheet[1], backPath: bmdFixture.sheet[1] })
      .sheet({ frontPath: bmdFixture.sheet[0], backPath: bmdFixture.sheet[1] })
      .finishFeedingLeaves(1)
      .end();
    const session = scanner.withNextScannerSession();

    await apiClient.scanBatch();
    await vi.waitFor(() => expect(pausing).toBeDefined());
    await assertDefined(pausing);
    const status = await apiClient.getStatus();
    expect(status).toMatchObject({
      state: 'needsReview',
      sheetsAboveCount: 2,
      reviewSheetCount: 1,
      isScanningRemainingSheets: false,
      uncountedSheetCount: 1,
      isFromManualPause: true,
    });
    expect(status.batches[0]!.count).toEqual(3);
    expect(session.finishFeedingCalls).toContainEqual({
      dropLaterSheets: true,
    });
  });
});

test('scanner error when the scanner will not stop for a manual pause', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  const scannedBallot: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[0],
    backPath: bmdFixture.sheet[1],
  };
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    let pausing: Promise<void> | undefined;
    scanner
      .withNextScannerSession()
      .sheet(scannedBallot, () => {
        setImmediate(() => {
          pausing = apiClient.pauseBatch();
        });
      })
      .finishFeedingFails({ code: 'scan_failed', message: 'would not stop' })
      .end();

    await apiClient.scanBatch();
    await vi.waitFor(() => expect(pausing).toBeDefined());
    await assertDefined(pausing);
    expect(await apiClient.getStatus()).toMatchObject({
      state: 'error',
      errorReason: { type: 'scanner', code: 'scan_failed' },
    });
  });
});

test('a double feed after a sheet that needs review still stops for that review', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: 'central-scanning' });

    scanner
      .withNextScannerSession()
      // Invalid BMD ballot
      .sheet({ frontPath: bmdFixture.sheet[1], backPath: bmdFixture.sheet[1] })
      .error({ code: 'double_feed', message: 'double-fed sheet 2' })
      .finishFeedingLeaves(1, true)
      .end();

    await apiClient.scanBatch();
    await waitForStatus(apiClient, {
      state: 'needsReview',
      reviewSheetCount: 1,
      isScanningRemainingSheets: false,
      uncountedSheetCount: 1,
    });

    await apiClient.rejectSheet();
    expect(await apiClient.getStatus()).toMatchObject({
      state: 'paused',
      pauseReason: {
        type: 'review',
        uncountedSheetCount: 1,
        isFromManualPause: false,
        doubleFed: true,
      },
    });
  });
});

test('discardBatch deletes the paused batch', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  const scannedBallot: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[0],
    backPath: bmdFixture.sheet[1],
  };
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    scanner.withNextScannerSession().sheet(scannedBallot).end();
    await apiClient.scanBatch();
    const pausedStatus = await waitForStatus(apiClient, {
      state: 'paused',
      pauseReason: { type: 'tray-empty' },
    });
    expect(pausedStatus.batches[0]!.count).toEqual(1);
    const batchId = pausedStatus.batches[0]!.id;
    expect((await readdir(workspace.batchImagesPath(batchId))).sort()).toEqual([
      expect.stringMatching(/-back\.png$/),
      expect.stringMatching(/-front\.png$/),
      'raw',
    ]);

    await apiClient.discardBatch();
    const status = await apiClient.getStatus();
    expect(status.state).toEqual('idle');
    expect(status.batches).toEqual([]);
    expect(workspace.store.getBallotsCounted()).toEqual(0);
    expect(existsSync(workspace.batchImagesPath(batchId))).toEqual(false);
    expect(await readdir(workspace.ballotImagesPath)).toEqual([]);

    scanner.withNextScannerSession().sheet(scannedBallot).end();
    await apiClient.scanBatch();
    const nextBatchStatus = await waitForStatus(apiClient, {
      state: 'paused',
      pauseReason: { type: 'tray-empty' },
    });
    expect(nextBatchStatus.batches).toEqual([
      expect.objectContaining({ batchNumber: 1, label: 'Batch 1', count: 1 }),
    ]);
  });
});

test('rejectSheet after invalid ballot', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    const incrementLifetimeSheetCount = vi
      .spyOn(workspace.lifetimeSheetCounter, 'increment')
      .mockResolvedValue();
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: 'central-scanning' });

    scanner
      .withNextScannerSession()
      .sheet({
        frontPath: bmdFixture.sheet[0],
        backPath: bmdFixture.sheet[1],
      })
      // Invalid BMD ballot
      .sheet({ frontPath: bmdFixture.sheet[1], backPath: bmdFixture.sheet[1] })
      .stopFeedingLeaves(2, true)
      .end();

    await apiClient.scanBatch();
    const { sheetId } = await waitForStatus(apiClient, {
      state: 'needsReview',
      uncountedSheetCount: 2,
    });
    expect(await apiClient.getSheetForReview({ sheetId })).toEqual({
      sheetInterpretation: {
        type: 'InvalidSheet',
        reason: { type: 'unreadable' },
      },
      images: [ANY_BALLOT_IMAGE, ANY_BALLOT_IMAGE],
    });
    {
      const status = await apiClient.getStatus();
      expect(status.canUnconfigure).toEqual(true);
      expect(status.batches.length).toEqual(1);
      expect(status.batches[0]).toEqual<BatchInfo>({
        id: expect.any(String),
        batchNumber: 1,
        label: 'Batch 1',
        count: 2,
        startedAt: expect.any(String),
        endedAt: undefined, // not ended
        pollingPlaceId: 'central-scanning',
      });
    }
    expect(incrementLifetimeSheetCount).toHaveBeenCalledOnce();
    await apiClient.rejectSheet();
    expect(await apiClient.getStatus()).toMatchObject({
      state: 'paused',
      pauseReason: {
        type: 'review',
        uncountedSheetCount: 2,
        isFromManualPause: false,
        doubleFed: true,
      },
    });
    expect(incrementLifetimeSheetCount).toHaveBeenCalledOnce();
    scanner
      .withNextScannerSession()
      .error({ code: 'error_active', message: 'scanner shows an error' })
      .end();
    await apiClient.resumeBatch();
    expect(await apiClient.getStatus()).toMatchObject({
      state: 'paused',
      pauseReason: {
        type: 'review',
        uncountedSheetCount: 0,
        isFromManualPause: false,
        doubleFed: true,
      },
      isScannerErrorActive: true,
    });
    scanner
      .withNextScannerSession()
      .sheet({ frontPath: bmdFixture.sheet[0], backPath: bmdFixture.sheet[1] })
      .end();
    await apiClient.resumeBatch();
    await waitForStatus(apiClient, {
      state: 'paused',
      pauseReason: { type: 'tray-empty' },
    });
    await apiClient.saveBatch();
    {
      const status = await apiClient.getStatus();
      expect(status.canUnconfigure).toEqual(true);
      expect(status.batches.length).toEqual(1);
      expect(status.batches[0]).toEqual<BatchInfo>({
        id: expect.any(String),
        batchNumber: 1,
        label: 'Batch 1',
        count: 2, // bad ballot removed
        startedAt: expect.any(String),
        endedAt: expect.any(String),
        pollingPlaceId: 'central-scanning',
      });
    }
    expect(incrementLifetimeSheetCount).toHaveBeenCalledTimes(2);
  });
});

test('review waits for the sheets the scanner already fed, queueing those that need review', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  const validSheet: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[0],
    backPath: bmdFixture.sheet[1],
  };
  const invalidSheet: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[1],
    backPath: bmdFixture.sheet[1],
  };
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    const incrementLifetimeSheetCount = vi
      .spyOn(workspace.lifetimeSheetCounter, 'increment')
      .mockResolvedValue();
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: 'central-scanning' });

    const remainingSheetsFed = deferred<void>();
    const session = scanner.withNextScannerSession();
    session
      .sheet(validSheet)
      .sheet(invalidSheet)
      .waitFor(remainingSheetsFed.promise)
      .sheet(validSheet)
      .sheet(invalidSheet)
      .sheet(validSheet)
      .finishFeedingLeaves(1)
      .end();

    await apiClient.scanBatch();
    const firstReview = await waitForStatus(apiClient, {
      state: 'needsReview',
      isScanningRemainingSheets: true,
    });
    expect(firstReview).toMatchObject({
      sheetsAboveCount: 0,
      reviewSheetCount: 1,
    });
    const pausing = apiClient.pauseBatch();
    remainingSheetsFed.resolve();
    await pausing;

    await waitForStatus(apiClient, {
      state: 'needsReview',
      sheetId: firstReview.sheetId,
      sheetsAboveCount: 4,
      reviewSheetCount: 2,
      isScanningRemainingSheets: false,
      uncountedSheetCount: 1,
      isFromManualPause: false,
    });
    expect(session.finishFeedingCalls).toContainEqual({
      dropLaterSheets: false,
    });
    expect(incrementLifetimeSheetCount).toHaveBeenCalledTimes(3);

    await apiClient.rejectSheet();
    const secondReview = await apiClient.getStatus();
    expect(secondReview).toMatchObject({
      state: 'needsReview',
      sheetsAboveCount: 2,
      reviewSheetCount: 1,
    });
    assert(secondReview.state === 'needsReview');
    expect(secondReview.sheetId).not.toEqual(firstReview.sheetId);

    await apiClient.acceptSheet();
    const status = await apiClient.getStatus();
    expect(status).toMatchObject({
      state: 'paused',
      pauseReason: { type: 'review', uncountedSheetCount: 1 },
    });
    expect(status.batches[0]!.count).toEqual(4);
    expect(incrementLifetimeSheetCount).toHaveBeenCalledTimes(4);
  });
});

test('scanner error when the scanner will not stop for review', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const bmdFixture = await generateBmdBallotFixture();
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: 'central-scanning' });

    scanner
      .withNextScannerSession()
      // Invalid BMD ballot
      .sheet({ frontPath: bmdFixture.sheet[1], backPath: bmdFixture.sheet[1] })
      .stopFeedingFails({ code: 'scan_failed', message: 'would not stop' })
      .end();

    await apiClient.scanBatch();
    await waitForStatus(apiClient, {
      state: 'error',
      errorReason: { type: 'scanner', code: 'scan_failed' },
    });
  });
});

test('scanBatch with streaked page', async () => {
  const { electionDefinition } = vxFamousNamesFixtures;
  const [frontImageData, backImageData] = asSheet(
    await iter(
      pdfToImages(
        Uint8Array.from(await readFile(vxFamousNamesFixtures.markedBallotPath)),
        { scale: 200 / 72 }
      )
    )
      .map(({ page }) => page)
      .toArray()
  );
  // add a vertical streak
  for (
    let offset = 500;
    offset < frontImageData.data.length;
    offset += frontImageData.width * 4
  ) {
    frontImageData.data[offset] = 0;
    frontImageData.data[offset + 1] = 0;
    frontImageData.data[offset + 2] = 0;
    frontImageData.data[offset + 3] = 255;
  }

  const frontPath = makeTemporaryPath();
  const backPath = makeTemporaryPath();
  await writeImageData(frontPath, frontImageData);
  await writeImageData(backPath, backImageData);

  const scannedBallot: ScannedSheetInfo = {
    frontPath,
    backPath,
  };

  // try with vertical streak detection enabled
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        disableVerticalStreakDetection: false,
      },
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: 'central-scanning' });

    scanner.withNextScannerSession().sheet(scannedBallot).end();

    await apiClient.scanBatch();
    const { sheetId } = await waitForStatus(apiClient, {
      state: 'needsReview',
    });
    expect(
      (await apiClient.getSheetForReview({ sheetId })).sheetInterpretation
    ).toEqual({
      type: 'InvalidSheet',
      reason: { type: 'vertical_streaks_detected' },
    });

    // adjudication should be needed because of the vertical streak
    const [frontPage] = workspace.store.getSheetInterpretation(sheetId);
    expect(frontPage).toMatchObject<Partial<PageInterpretation>>({
      type: 'UnreadablePage',
      reason: 'verticalStreaksDetected',
    });
  });

  // try again with vertical streak detection disabled
  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        disableVerticalStreakDetection: true,
      },
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: 'central-scanning' });

    scanner.withNextScannerSession().sheet(scannedBallot).end();

    await apiClient.scanBatch();
    await waitForStatus(apiClient, {
      state: 'paused',
      pauseReason: { type: 'tray-empty' },
    });

    // no adjudication should be needed
    expect(workspace.store.getBallotsCounted()).toEqual(1);
  });
});

test('accepting a sheet that needs review keeps it and continues scanning', async () => {
  const { electionDefinition } = vxFamousNamesFixtures;
  const [frontImageData, backImageData] = asSheet(
    await iter(
      pdfToImages(
        Uint8Array.from(await readFile(vxFamousNamesFixtures.blankBallotPath)),
        { scale: 200 / 72 }
      )
    )
      .map(({ page }) => page)
      .toArray()
  );
  const frontPath = makeTemporaryPath();
  const backPath = makeTemporaryPath();
  await writeImageData(frontPath, frontImageData);
  await writeImageData(backPath, backImageData);

  await withApp(async ({ auth, apiClient, scanner, workspace, logger }) => {
    const incrementLifetimeSheetCount = vi
      .spyOn(workspace.lifetimeSheetCounter, 'increment')
      .mockResolvedValue();
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        centralScanAdjudicationReasons: [AdjudicationReason.BlankBallot],
      },
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: 'central-scanning' });

    scanner.withNextScannerSession().sheet({ frontPath, backPath }).end();

    await apiClient.scanBatch();
    const { sheetId } = await waitForStatus(apiClient, {
      state: 'needsReview',
    });
    expect(await apiClient.getSheetForReview({ sheetId })).toEqual({
      sheetInterpretation: {
        type: 'NeedsReviewSheet',
        reasons: [{ type: AdjudicationReason.BlankBallot }],
      },
      images: [
        {
          ...ANY_BALLOT_IMAGE,
          layout: expect.objectContaining({
            metadata: expect.objectContaining({ pageNumber: 1 }),
          }),
        },
        {
          ...ANY_BALLOT_IMAGE,
          layout: expect.objectContaining({
            metadata: expect.objectContaining({ pageNumber: 2 }),
          }),
        },
      ],
    });
    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.ScannerEvent,
      'system',
      expect.objectContaining({
        message: expect.stringMatching(
          /^Event: done\.invoke\..*interpretingSheet/
        ),
        eventObject: expect.stringContaining('"reasons":["BlankBallot"]'),
      }),
      expect.any(Function)
    );
    expect(logger.log).toHaveBeenCalledWith(
      LogEventId.ScannerStateChanged,
      'system',
      expect.objectContaining({
        changedFields: expect.stringContaining(`"sheetId":"${sheetId}"`),
      }),
      expect.any(Function)
    );
    expect(incrementLifetimeSheetCount).not.toHaveBeenCalled();

    await apiClient.acceptSheet();
    expect(await apiClient.getStatus()).toMatchObject({
      state: 'paused',
      pauseReason: { type: 'review' },
    });
    expect(incrementLifetimeSheetCount).toHaveBeenCalledOnce();
    scanner.withNextScannerSession().end();
    await apiClient.resumeBatch();
    await waitForStatus(apiClient, {
      state: 'paused',
      pauseReason: { type: 'tray-empty' },
    });
    await apiClient.saveBatch();

    const status = await apiClient.getStatus();
    expect(status.state).toEqual('idle');
    expect(status.batches).toEqual([
      expect.objectContaining({ count: 1, endedAt: expect.any(String) }),
    ]);
    expect(workspace.store.getBallotsCounted()).toEqual(1);
  });
});

test('sends a sheet with marginal marks for review when enabled', async () => {
  const { electionDefinition, misvotedBallot } = vxFamousNamesFixtures;
  const [frontImageData, backImageData] = asSheet(
    await iter(
      pdfToImages(
        Uint8Array.from(
          await readFile(vxFamousNamesFixtures.misvotedBallotPath)
        ),
        { scale: 200 / 72 }
      )
    )
      .map(({ page }) => page)
      .toArray()
  );
  const frontPath = makeTemporaryPath();
  const backPath = makeTemporaryPath();
  await writeImageData(frontPath, frontImageData);
  await writeImageData(backPath, backImageData);

  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        // Wide enough gap between the marginal and definite thresholds that
        // every partially filled bubble on the fixture scores as marginal.
        markThresholds: {
          ...DEFAULT_SYSTEM_SETTINGS.markThresholds,
          marginal: 0.03,
          definite: 0.15,
        },
        centralScanAdjudicationReasons: [AdjudicationReason.MarginalMark],
      },
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: 'central-scanning' });

    scanner.withNextScannerSession().sheet({ frontPath, backPath }).end();

    await apiClient.scanBatch();
    const { sheetId } = await waitForStatus(apiClient, {
      state: 'needsReview',
    });
    expect(await apiClient.getSheetForReview({ sheetId })).toMatchObject({
      sheetInterpretation: {
        type: 'NeedsReviewSheet',
        reasons: misvotedBallot.marginalMarks.map(
          ({ contestId, optionId }) => ({
            type: AdjudicationReason.MarginalMark,
            contestId,
            optionId,
          })
        ),
      },
    });

    await apiClient.acceptSheet();
    scanner.withNextScannerSession().end();
    await apiClient.resumeBatch();
    await waitForStatus(apiClient, {
      state: 'paused',
      pauseReason: { type: 'tray-empty' },
    });
    await apiClient.saveBatch();
    expect(workspace.store.getBallotsCounted()).toEqual(1);
  });
});

test('rejects ballots whose precinct is not in the selected polling place', async () => {
  // The famous names fixture's ballot is for precinct '23'. Select the
  // '20-polling-place' location (which covers only precinct '20') so the
  // scanned ballot is rejected as being outside the selected polling place.
  const bmdFixture = await generateBmdBallotFixture();
  const scannedBallot: ScannedSheetInfo = {
    frontPath: bmdFixture.sheet[0],
    backPath: bmdFixture.sheet[1],
  };

  await withApp(async ({ auth, apiClient, scanner, workspace }) => {
    const incrementLifetimeSheetCount = vi
      .spyOn(workspace.lifetimeSheetCounter, 'increment')
      .mockResolvedValue();
    mockElectionManagerAuth(auth, bmdFixture.electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition: bmdFixture.electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setTestMode({ testMode: true });
    await apiClient.setPollingPlaceId({ id: '20-polling-place' });

    scanner.withNextScannerSession().sheet(scannedBallot).end();

    await apiClient.scanBatch();
    const { sheetId } = await waitForStatus(apiClient, {
      state: 'needsReview',
    });
    expect(
      (await apiClient.getSheetForReview({ sheetId })).sheetInterpretation
    ).toEqual({
      type: 'InvalidSheet',
      reason: { type: 'invalid_precinct' },
    });

    const [frontPage] = workspace.store.getSheetInterpretation(sheetId);
    expect(frontPage).toMatchObject({
      type: 'InvalidPrecinctPage',
      metadata: expect.objectContaining({ precinctId: '23' }),
    });
    expect(incrementLifetimeSheetCount).not.toHaveBeenCalled();
  });
});

test('reports whether the scanner is attached', async () => {
  await withApp(async ({ apiClient, scanner }) => {
    const isAttached = vi.spyOn(scanner, 'isAttached').mockReturnValue(false);
    expect(await apiClient.getStatus()).toMatchObject({
      state: 'idle',
      isScannerAttached: false,
    });

    isAttached.mockReturnValue(true);
    expect(await apiClient.getStatus()).toMatchObject({
      state: 'idle',
      isScannerAttached: true,
    });
  });
});

test('setIsDoubleFeedEjectionEnabled', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  await withApp(async ({ auth, apiClient, scanner, workspace, logger }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    expect(await apiClient.getDoubleFeedEjectionStatus()).toEqual({
      isSupported: false,
      isEnabled: true,
    });
    vi.spyOn(scanner, 'canEjectDoubleFeeds').mockReturnValue(true);
    expect(await apiClient.getDoubleFeedEjectionStatus()).toEqual({
      isSupported: true,
      isEnabled: true,
    });

    await apiClient.setIsDoubleFeedEjectionEnabled({ isEnabled: false });
    expect(await apiClient.getDoubleFeedEjectionStatus()).toEqual({
      isSupported: true,
      isEnabled: false,
    });
    expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
      LogEventId.DoubleFeedEjectionToggled,
      {
        disposition: 'success',
        message:
          'User disabled sending double-fed sheets to the rear output tray.',
      }
    );

    await apiClient.setIsDoubleFeedEjectionEnabled({ isEnabled: true });
    expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
      LogEventId.DoubleFeedEjectionToggled,
      {
        disposition: 'success',
        message:
          'User enabled sending double-fed sheets to the rear output tray.',
      }
    );

    const imprinterCheck = deferred<boolean>();
    vi.spyOn(scanner, 'isImprinterDetected').mockReturnValueOnce(
      imprinterCheck.promise
    );
    scanner.withNextScannerSession().end();
    const starting = apiClient.scanBatch();
    await waitForStatus(apiClient, { state: 'scanning' });
    await expect(
      apiClient.setIsDoubleFeedEjectionEnabled({ isEnabled: false })
    ).rejects.toThrow(
      'Attempting to change double feed ejection while a batch is in progress'
    );
    expect(await apiClient.getDoubleFeedEjectionStatus()).toEqual({
      isSupported: true,
      isEnabled: true,
    });

    imprinterCheck.resolve(false);
    await starting;
  });
});

test('setIsImprintingEnabled', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  await withApp(async ({ auth, apiClient, scanner, workspace, logger }) => {
    mockElectionManagerAuth(auth, electionDefinition);
    await configureStore(workspace.store, {
      electionDefinition,
      jurisdiction,
      electionPackageHash: 'test-election-package-hash',
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
    });
    await apiClient.setPollingPlaceId({ id: '23-polling-place' });

    expect(await apiClient.getImprintingStatus()).toEqual({
      isImprinterDetected: false,
      isImprintingEnabled: true,
    });

    await apiClient.setIsImprintingEnabled({ isImprintingEnabled: false });
    expect(await apiClient.getImprintingStatus()).toEqual({
      isImprinterDetected: false,
      isImprintingEnabled: false,
    });
    expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
      LogEventId.ImprintingToggled,
      {
        disposition: 'success',
        message: 'User disabled imprinting.',
      }
    );

    await apiClient.setIsImprintingEnabled({ isImprintingEnabled: true });
    expect(await apiClient.getImprintingStatus()).toEqual({
      isImprinterDetected: false,
      isImprintingEnabled: true,
    });
    expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
      LogEventId.ImprintingToggled,
      {
        disposition: 'success',
        message: 'User enabled imprinting.',
      }
    );

    const imprinterCheck = deferred<boolean>();
    vi.spyOn(scanner, 'isImprinterDetected').mockReturnValueOnce(
      imprinterCheck.promise
    );
    scanner.withNextScannerSession().end();
    const starting = apiClient.scanBatch();
    await waitForStatus(apiClient, { state: 'scanning' });
    await expect(
      apiClient.setIsImprintingEnabled({ isImprintingEnabled: false })
    ).rejects.toThrow(
      'Attempting to change imprinting while a batch is in progress'
    );
    expect(await apiClient.getImprintingStatus()).toEqual({
      isImprinterDetected: false,
      isImprintingEnabled: true,
    });

    imprinterCheck.resolve(false);
    await starting;
  });
});
