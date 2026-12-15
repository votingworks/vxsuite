import { Buffer } from 'node:buffer';
import { expect, type Mock, onTestFinished, test, vi } from 'vitest';
import { assertDefined, deferred } from '@votingworks/basics';
import {
  makeTemporaryDirectory,
  readElectionGeneralDefinition,
} from '@votingworks/fixtures';
import {
  LogEventId,
  mockBaseLogger,
  mockLogger,
  type MockLogger,
} from '@votingworks/logging';
import {
  AdjudicationReason,
  type AdjudicationReasonInfo,
  anyPollingPlace,
  type EncodedImage,
} from '@votingworks/types';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createWorkspace, type Workspace } from './util/workspace.ts';
import { makeMockScanner, type MockScanner } from '../test/util/mocks.ts';
import type { BatchScanner, ScanOptions } from './batch_scanner.ts';
import {
  type BatchScannerStateMachine,
  cleanLogData,
  createBatchScannerStateMachine,
} from './scanner.ts';
import type { BatchScannerMachineStatus } from './types.ts';
import { configureStore } from '../test/helpers/setup_app.ts';

const electionDefinition = readElectionGeneralDefinition();
const { election } = electionDefinition;

async function waitForStatus(
  machine: BatchScannerStateMachine,
  status: Partial<BatchScannerMachineStatus>
): Promise<void> {
  await vi.waitFor(() => expect(machine.status()).toMatchObject(status), {
    timeout: 2_000,
  });
}

async function setup(scanner: BatchScanner = makeMockScanner()): Promise<{
  machine: BatchScannerStateMachine;
  workspace: Workspace;
  logger: MockLogger;
}> {
  const workspace = createWorkspace(
    makeTemporaryDirectory(),
    mockBaseLogger({ fn: vi.fn })
  );
  const logger = mockLogger({ fn: vi.fn });
  const machine = createBatchScannerStateMachine({
    workspace,
    scanner,
    logger,
  });
  onTestFinished(() => machine.stop());
  await waitForStatus(machine, { state: 'idle' });
  return { machine, workspace, logger };
}

async function configureElection(workspace: Workspace): Promise<void> {
  await configureStore(workspace.store, {
    electionDefinition,
    jurisdiction: 'test-jurisdiction',
    electionPackageHash: 'test-hash',
    pollingPlaceId: anyPollingPlace(election).id,
  });
}

function expectErrorEventLogged(logger: MockLogger, message: string): void {
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ScannerEvent,
    'system',
    expect.objectContaining({
      message: expect.stringMatching(/^Event: error\.platform/),
      eventObject: expect.stringContaining(message),
    }),
    expect.any(Function)
  );
}

function rawImageDirectory(workspace: Workspace, batchId: string): string {
  return join(workspace.batchImagesPath(batchId), 'raw');
}

function settlesBeforeNextMacrotask(
  promise: Promise<unknown>
): Promise<boolean> {
  return Promise.race([
    promise.then(() => true),
    new Promise<boolean>((resolve) => {
      setImmediate(() => resolve(false));
    }),
  ]);
}

function failNextEndBatchOnce(
  scanner: MockScanner,
  error: Error
): Mock<() => Promise<void>> {
  const endBatch = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(error)
    .mockResolvedValue(undefined);
  const startBatch = scanner.startBatch.bind(scanner);
  vi.spyOn(scanner, 'startBatch').mockImplementationOnce((options) => ({
    ...startBatch(options),
    endBatch,
  }));
  return endBatch;
}

test('save batch after pause from empty input tray', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);

  scanner.withNextScannerSession().end();
  await machine.startBatch();
  const [batch] = workspace.store.getBatches();
  expect(batch).toEqual(
    expect.objectContaining({ count: 0, endedAt: undefined })
  );
  await waitForStatus(machine, {
    state: 'paused',
    batchId: batch!.id,
    pauseReason: { type: 'tray-empty' },
  });
  expect(existsSync(rawImageDirectory(workspace, batch!.id))).toEqual(true);

  await machine.saveBatch();
  expect(machine.status()).toEqual({ state: 'idle' });
  expect(workspace.store.getBatches()[0]).toEqual(
    expect.objectContaining({ count: 0, endedAt: expect.any(String) })
  );
  expect(existsSync(workspace.batchImagesPath(batch!.id))).toEqual(true);
  expect(existsSync(rawImageDirectory(workspace, batch!.id))).toEqual(false);

  expect(logger.log).toHaveBeenCalledWith(LogEventId.ScannerEvent, 'unknown', {
    message: 'Event: START_BATCH',
    eventObject: '{"type":"START_BATCH"}',
  });
  expect(logger.log).toHaveBeenCalledWith(LogEventId.ScannerEvent, 'unknown', {
    message: 'Event: SAVE_BATCH',
    eventObject: '{"type":"SAVE_BATCH"}',
  });
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ScannerStateChanged,
    'system',
    expect.objectContaining({
      changedFields: expect.stringContaining(`"batchId":"${batch!.id}"`),
    }),
    expect.any(Function)
  );
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ScannerBatchStarted,
    'unknown',
    expect.objectContaining({ disposition: 'success', batchId: batch!.id })
  );
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ScannerBatchEnded,
    'unknown',
    expect.objectContaining({
      disposition: 'success',
      batchId: batch!.id,
      sheetCount: 0,
    })
  );
});

test('resuming a paused batch restarts the scanner session', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);

  scanner.withNextScannerSession().end();
  await machine.startBatch();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });

  const imprinterCheck = deferred<boolean>();
  vi.spyOn(scanner, 'isImprinterDetected').mockReturnValueOnce(
    imprinterCheck.promise
  );
  const sheetHeldInScanner = deferred<void>();
  scanner.withNextScannerSession().waitFor(sheetHeldInScanner.promise).end();

  const resuming = machine.resumeBatch();
  expect(machine.status()).toMatchObject({ state: 'paused' });
  expect(await settlesBeforeNextMacrotask(resuming)).toEqual(false);
  imprinterCheck.resolve(false);
  await resuming;
  expect(machine.status()).toMatchObject({ state: 'scanning' });
  expect(logger.log).toHaveBeenCalledWith(LogEventId.ScannerEvent, 'unknown', {
    message: 'Event: RESUME_BATCH',
    eventObject: '{"type":"RESUME_BATCH"}',
  });
});

test('imprint prefix is unique across pauses within a batch', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace } = await setup(scanner);
  await configureElection(workspace);
  vi.spyOn(scanner, 'isImprinterDetected').mockResolvedValue(true);
  const startBatch = vi.spyOn(scanner, 'startBatch');

  scanner.withNextScannerSession().end();
  await machine.startBatch();
  const [batch] = workspace.store.getBatches();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });

  scanner.withNextScannerSession().end();
  await machine.resumeBatch();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });

  scanner.withNextScannerSession().end();
  await machine.resumeBatch();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });

  await machine.saveBatch();
  scanner.withNextScannerSession().end();
  await machine.startBatch();
  const newBatch = assertDefined(
    workspace.store.getBatches().find((b) => b.id !== batch!.id)
  );
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });

  expect(
    startBatch.mock.calls.map(([options]) => options?.imprintIdPrefix)
  ).toEqual([
    `${batch!.id}_0`,
    `${batch!.id}_1`,
    `${batch!.id}_2`,
    `${newBatch.id}_0`,
  ]);
});

test('tells the scanner whether to eject double feeds and counts those it ejects', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace } = await setup(scanner);
  await configureElection(workspace);
  const startBatch = vi.spyOn(scanner, 'startBatch');

  scanner.withNextScannerSession().end();
  await machine.startBatch();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });
  const [batch] = workspace.store.getBatches();
  const [[options]] = startBatch.mock.calls as [[ScanOptions]];
  expect(options.ejectDoubleFeeds).toEqual(true);
  options.onDoubleFeedEjected!();
  expect(workspace.store.getBatch(batch!.id).ejectedDoubleFeedCount).toEqual(1);
});

test('does not imprint when imprinting is disabled, even when an imprinter is attached', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);
  workspace.store.setIsImprintingEnabled(false);
  vi.spyOn(scanner, 'isImprinterDetected').mockResolvedValue(true);
  const startBatch = vi.spyOn(scanner, 'startBatch');

  scanner.withNextScannerSession().end();
  await machine.startBatch();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });

  expect(startBatch).toHaveBeenCalledWith(
    expect.objectContaining({ imprintIdPrefix: undefined })
  );
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ImprinterStatus,
    'system',
    { message: 'Imprinter is attached, but imprinting is disabled.' }
  );

  vi.spyOn(scanner, 'isImprinterDetected').mockResolvedValue(false);
  scanner.withNextScannerSession().end();
  await machine.resumeBatch();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });

  expect(startBatch).toHaveBeenLastCalledWith(
    expect.objectContaining({ imprintIdPrefix: undefined })
  );
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ImprinterStatus,
    'system',
    { message: 'Imprinter is not attached, and imprinting is disabled.' }
  );
});

test('discarding a paused batch deletes it', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);

  scanner.withNextScannerSession().end();
  await machine.startBatch();
  const [batch] = workspace.store.getBatches();
  await waitForStatus(machine, { state: 'paused' });

  await machine.discardBatch();
  expect(machine.status()).toEqual({ state: 'idle' });
  expect(workspace.store.getBatches()).toEqual([]);
  expect(existsSync(workspace.batchImagesPath(batch!.id))).toEqual(false);
  expect(logger.log).toHaveBeenCalledWith(LogEventId.ScannerEvent, 'unknown', {
    message: 'Event: DISCARD_BATCH',
    eventObject: '{"type":"DISCARD_BATCH"}',
  });
  expect(logger.log).not.toHaveBeenCalledWith(
    LogEventId.ScannerBatchEnded,
    expect.any(String),
    expect.anything()
  );
});

test('error when starting a batch', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);

  vi.spyOn(scanner, 'startBatch').mockImplementation(() => {
    throw new Error('scanner unavailable');
  });
  await machine.startBatch();
  expect(workspace.store.getBatches()).toHaveLength(1);
  const [batch] = workspace.store.getBatches();
  expect(machine.status()).toEqual({
    state: 'error',
    batchId: batch!.id,
    errorReason: { type: 'internal' },
  });
  expect(existsSync(workspace.batchImagesPath(batch!.id))).toEqual(true);
  expectErrorEventLogged(logger, 'scanner unavailable');
  expect(logger.log).not.toHaveBeenCalledWith(
    LogEventId.ScannerBatchStarted,
    'unknown',
    expect.objectContaining({ disposition: 'success' })
  );

  await machine.discardBatch();
  expect(machine.status()).toEqual({ state: 'idle' });
  expect(workspace.store.getBatches()).toEqual([]);
  expect(existsSync(workspace.batchImagesPath(batch!.id))).toEqual(false);
});

test('error in scanning', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);

  scanner
    .withNextScannerSession()
    .error({ code: 'jammed', message: 'paper jam' })
    .end();
  const finishBatchSpy = vi.spyOn(workspace.store, 'finishBatch');
  await machine.startBatch();
  await waitForStatus(machine, { state: 'error' });

  const [batch] = workspace.store.getBatches();
  expect(batch).toEqual(
    expect.objectContaining({ count: 0, endedAt: undefined })
  );
  expect(finishBatchSpy).not.toHaveBeenCalled();
  expect(machine.status()).toEqual({
    state: 'error',
    batchId: batch!.id,
    errorReason: { type: 'scanner', code: 'jammed' },
  });
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ScannerEvent,
    'system',
    expect.objectContaining({
      message: 'Scanner reported an error: jammed (paper jam)',
      disposition: 'failure',
    })
  );

  await machine.discardBatch();
  expect(machine.status()).toEqual({ state: 'idle' });
  expect(workspace.store.getBatches()).toEqual([]);
  expect(existsSync(workspace.batchImagesPath(batch!.id))).toEqual(false);

  scanner.withNextScannerSession().end();
  await machine.startBatch();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });
  await machine.saveBatch();
  expect(machine.status()).toEqual({ state: 'idle' });
  expect(finishBatchSpy).toHaveBeenCalledWith(expect.any(String));
});

test('pauses for a double feed and stays paused until the scanner error is cleared', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);

  scanner
    .withNextScannerSession()
    .error({ code: 'double_feed', message: 'double-fed sheet 3' })
    .end();
  await machine.startBatch();
  const [batch] = workspace.store.getBatches();
  await waitForStatus(machine, {
    state: 'paused',
    batchId: batch!.id,
    pauseReason: { type: 'double-feed' },
  });
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ScannerEvent,
    'system',
    expect.objectContaining({
      message: 'Scanner reported an error: double_feed (double-fed sheet 3)',
      disposition: 'failure',
    })
  );

  scanner
    .withNextScannerSession()
    .error({ code: 'error_active', message: 'scanner shows an error' })
    .end();
  await machine.resumeBatch();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'double-feed' },
    isScannerErrorActive: true,
  });

  scanner.withNextScannerSession().end();
  await machine.resumeBatch();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });
  expect(machine.status()).not.toHaveProperty('isScannerErrorActive');
  await machine.saveBatch();
  expect(workspace.store.getBatches()).toEqual([
    expect.objectContaining({ id: batch!.id, endedAt: expect.any(String) }),
  ]);
});

test('unexpected failure in scanning', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);

  scanner.withNextScannerSession().crash(new Error('daemon crashed')).end();
  await machine.startBatch();
  await waitForStatus(machine, { state: 'error' });

  const [batch] = workspace.store.getBatches();
  expect(machine.status()).toEqual({
    state: 'error',
    batchId: batch!.id,
    errorReason: { type: 'internal' },
  });
  expectErrorEventLogged(logger, 'daemon crashed');

  await machine.discardBatch();
  expect(machine.status()).toEqual({ state: 'idle' });
});

test('error in interpreting', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);

  scanner
    .withNextScannerSession()
    .sheet({ frontPath: '/not/a/front.png', backPath: '/not/a/back.png' })
    .end();
  await machine.startBatch();
  await waitForStatus(machine, { state: 'error' });

  const [batch] = workspace.store.getBatches();
  expect(batch).toEqual(
    expect.objectContaining({ count: 0, endedAt: undefined })
  );
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ScannerEvent,
    'system',
    expect.objectContaining({
      message: expect.stringMatching(/^Event: error\.platform/),
    }),
    expect.any(Function)
  );

  await machine.discardBatch();
  expect(machine.status()).toEqual({ state: 'idle' });
});

test('error decoding in-memory images', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace } = await setup(scanner);
  await configureElection(workspace);

  const garbage: EncodedImage = { encoded: Buffer.from('not an image') };
  scanner
    .withNextScannerSession()
    .sheet({ images: [garbage, garbage] })
    .end();
  await machine.startBatch();
  await waitForStatus(machine, { state: 'error' });

  const [batch] = workspace.store.getBatches();
  expect(batch).toEqual(
    expect.objectContaining({ count: 0, endedAt: undefined })
  );
  await machine.discardBatch();
});

test('error in saving', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);
  vi.spyOn(workspace.store, 'finishBatch').mockImplementation(() => {
    throw new Error('database locked');
  });

  scanner.withNextScannerSession().end();
  await machine.startBatch();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });

  const [batch] = workspace.store.getBatches();
  await machine.saveBatch();
  expect(machine.status()).toEqual({
    state: 'error',
    batchId: batch!.id,
    errorReason: { type: 'internal' },
  });
  expect(workspace.store.getBatches()[0]).toEqual(
    expect.objectContaining({ count: 0, endedAt: undefined })
  );
  expectErrorEventLogged(logger, 'database locked');

  await machine.discardBatch();
  expect(machine.status()).toEqual({ state: 'idle' });
  expect(workspace.store.getBatches()).toEqual([]);
});

test('cleanLogData keeps only adjudication reason types and hides large values and images', () => {
  const overvote: AdjudicationReasonInfo = {
    type: AdjudicationReason.Overvote,
    contestId: 'contest-1',
    optionIds: ['option-1', 'option-2'],
    expected: 1,
  };
  const cleaned = JSON.parse(
    JSON.stringify(
      {
        data: { type: 'NeedsReviewSheet', reasons: [overvote] },
        batchContext: {
          control: { scanSheet: 'fn' },
          rawImageDirectory: '/tmp',
        },
        error: new Error('paper jam'),
        scannedSheet: undefined,
        sheet: { images: [{ encoded: Buffer.from('ballot') }] },
      },
      cleanLogData
    )
  );
  expect(cleaned).toEqual({
    data: { type: 'NeedsReviewSheet', reasons: ['Overvote'] },
    batchContext: { control: '[hidden]', rawImageDirectory: '/tmp' },
    error: { message: 'paper jam', stack: expect.any(String) },
    scannedSheet: 'undefined',
    sheet: { images: '[hidden]' },
  });
});

test('error: discard failure and success paths', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);

  const endBatch = failNextEndBatchOnce(
    scanner,
    new Error('scanner unresponsive')
  );
  scanner
    .withNextScannerSession()
    .error({ code: 'jammed', message: 'paper jam' })
    .end();
  await machine.startBatch();
  await waitForStatus(machine, { state: 'error' });
  const [batch] = workspace.store.getBatches();

  await machine.discardBatch();
  expect(machine.status()).toEqual({
    state: 'error',
    batchId: batch!.id,
    errorReason: { type: 'internal' },
  });
  expect(endBatch).toHaveBeenCalledTimes(1);
  expect(workspace.store.getBatches()).toHaveLength(1);
  expectErrorEventLogged(logger, 'scanner unresponsive');

  await machine.discardBatch();
  expect(machine.status()).toEqual({ state: 'idle' });
  expect(endBatch).toHaveBeenCalledTimes(2);
  expect(workspace.store.getBatches()).toEqual([]);
});

test('paused: discard failure and success paths', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);

  const endBatch = failNextEndBatchOnce(
    scanner,
    new Error('scanner unresponsive')
  );
  scanner.withNextScannerSession().end();
  await machine.startBatch();
  const [batch] = workspace.store.getBatches();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });

  await machine.discardBatch();
  expect(machine.status()).toEqual({
    state: 'error',
    batchId: batch!.id,
    errorReason: { type: 'internal' },
  });
  expect(endBatch).toHaveBeenCalledTimes(1);
  expect(workspace.store.getBatches()).toHaveLength(1);
  expectErrorEventLogged(logger, 'scanner unresponsive');

  await machine.discardBatch();
  expect(machine.status()).toEqual({ state: 'idle' });
  expect(endBatch).toHaveBeenCalledTimes(2);
  expect(workspace.store.getBatches()).toEqual([]);
  expect(existsSync(workspace.batchImagesPath(batch!.id))).toEqual(false);
});

test('resume: error in starting new scan session', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);

  scanner.withNextScannerSession().end();
  await machine.startBatch();
  const [batch] = workspace.store.getBatches();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });

  vi.spyOn(scanner, 'startBatch').mockImplementationOnce(() => {
    throw new Error('scanner unavailable');
  });
  await machine.resumeBatch();
  expect(machine.status()).toEqual({
    state: 'error',
    batchId: batch!.id,
    errorReason: { type: 'internal' },
  });
  expect(workspace.store.getBatches()[0]).toEqual(
    expect.objectContaining({ count: 0, endedAt: undefined })
  );
  expectErrorEventLogged(logger, 'scanner unavailable');

  await machine.discardBatch();
  expect(machine.status()).toEqual({ state: 'idle' });
  expect(workspace.store.getBatches()).toEqual([]);
  expect(existsSync(workspace.batchImagesPath(batch!.id))).toEqual(false);
});

test('discards a new batch when the scanner is disconnected before it feeds', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace, logger } = await setup(scanner);
  await configureElection(workspace);

  scanner
    .withNextScannerSession()
    .error({ code: 'disconnected', message: 'no scanner' })
    .end();
  await machine.startBatch();
  await waitForStatus(machine, { state: 'idle' });

  expect(workspace.store.getBatches()).toEqual([]);
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ScannerEvent,
    'system',
    expect.objectContaining({
      message: 'Scanner reported an error: disconnected (no scanner)',
      disposition: 'failure',
    })
  );
});

test('pauses a resumed batch when the scanner is disconnected before it feeds', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace } = await setup(scanner);
  await configureElection(workspace);

  scanner.withNextScannerSession().end();
  await machine.startBatch();
  const [batch] = workspace.store.getBatches();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });

  scanner
    .withNextScannerSession()
    .error({ code: 'disconnected', message: 'no scanner' })
    .end();
  await machine.resumeBatch();
  await waitForStatus(machine, {
    state: 'paused',
    pauseReason: { type: 'manual', uncountedSheetCount: 0 },
  });
  expect(workspace.store.getBatches()).toEqual([
    expect.objectContaining({ id: batch!.id }),
  ]);
});

test('tray empty pause reason takes precedence over manual pausing', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace } = await setup(scanner);
  await configureElection(workspace);

  const trayChecked = deferred<void>();
  const scannerWaiting = deferred<void>();
  scanner
    .withNextScannerSession()
    .waitFor(trayChecked.promise, () => scannerWaiting.resolve())
    .end();
  await machine.startBatch();
  await scannerWaiting.promise;

  const pausing = machine.pauseBatch();
  expect(machine.status()).toMatchObject({ state: 'scanning' });
  trayChecked.resolve();
  await pausing;
  expect(machine.status()).toMatchObject({
    state: 'paused',
    pauseReason: { type: 'tray-empty' },
  });
});

test.each(['start', 'resume'] as const)(
  'waits for a slow scanner connect when asked to %s',
  async (action) => {
    const scanner = makeMockScanner();
    const { machine, workspace } = await setup(scanner);
    await configureElection(workspace);
    if (action === 'resume') {
      scanner.withNextScannerSession().end();
      await machine.startBatch();
      await waitForStatus(machine, { state: 'paused' });
    }

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const imprinterCheck = deferred<boolean>();
    vi.spyOn(scanner, 'isImprinterDetected').mockReturnValueOnce(
      imprinterCheck.promise
    );
    scanner.withNextScannerSession().end();
    const acting =
      action === 'start' ? machine.startBatch() : machine.resumeBatch();
    await vi.advanceTimersByTimeAsync(60_000);

    imprinterCheck.resolve(false);
    await acting;
    expect(machine.status()).toMatchObject({
      state: 'paused',
      pauseReason: { type: 'tray-empty' },
    });
  }
);

test('waits for a slow scanner connect when asked to pause', async () => {
  const scanner = makeMockScanner();
  const { machine, workspace } = await setup(scanner);
  await configureElection(workspace);

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const imprinterCheck = deferred<boolean>();
  vi.spyOn(scanner, 'isImprinterDetected').mockReturnValueOnce(
    imprinterCheck.promise
  );
  scanner.withNextScannerSession().end();
  const starting = machine.startBatch();
  const pausing = machine.pauseBatch();
  await vi.advanceTimersByTimeAsync(60_000);

  imprinterCheck.resolve(false);
  await starting;
  await pausing;
  expect(machine.status()).toMatchObject({ state: 'paused' });
});

test.each(['start', 'resume'] as const)(
  'gives up on a scanner that never finishes connecting when asked to %s',
  async (action) => {
    const scanner = makeMockScanner();
    const { machine, workspace } = await setup(scanner);
    await configureElection(workspace);
    if (action === 'resume') {
      scanner.withNextScannerSession().end();
      await machine.startBatch();
      await waitForStatus(machine, { state: 'paused' });
    }

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.spyOn(scanner, 'isImprinterDetected').mockReturnValueOnce(
      deferred<boolean>().promise
    );
    const outcome = (
      action === 'start' ? machine.startBatch() : machine.resumeBatch()
    ).then(
      () => 'finished',
      (error: Error) => error.message
    );
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(await outcome).toMatch(/^Timeout/);
  }
);
