import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { type Device, isDeviceAttached } from '@votingworks/backend';
import { err, ok, range } from '@votingworks/basics';
import {
  type BaseLogger,
  LogEventId,
  mockBaseLogger,
} from '@votingworks/logging';
import {
  type Command,
  ControlType,
  createMockDaemon,
  type DaemonEvent,
  type ErrorCodeName,
  type ImageHeader,
  type MockScannerDaemon,
  ScannerClient,
  ScannerState,
  OutputTray,
  ScanSide,
  VX_BACK_IMPRINT_PROFILE_PATH,
  VX_PROFILE_PATH,
  withDoubleFeedEjection,
} from '@votingworks/deskpro-scanner';
import type {
  BatchControl,
  BatchScannerError,
  ScanOptions,
} from './batch_scanner.ts';
import { DRIVER_LOG_TAIL_LINES } from './deskpro_batch_feed.ts';
import {
  DESKPRO_APP_ID,
  DeskProBatchScanner,
  type DeskProBatchScannerOptions,
  INOTEC_DESKPRO_PRODUCT_ID,
  INOTEC_VENDOR_ID,
} from './deskpro_batch_scanner.ts';

vi.mock(import('@votingworks/backend'), async (importActual) => ({
  ...(await importActual()),
  isDeviceAttached: vi.fn(),
}));

const isDeviceAttachedMock = vi.mocked(isDeviceAttached);

beforeEach(() => {
  isDeviceAttachedMock.mockReturnValue(true);
});

const NO_MORE_SHEETS = ok(undefined);
/** A control type the feed doesn't act on. */
const CTYPE_FEEDERNEXT = 31;

const WAIT_OPTIONS = { interval: 1 } as const;
const PROFILE = readFileSync(VX_PROFILE_PATH, 'utf8');
const BACK_IMPRINT_PROFILE = readFileSync(VX_BACK_IMPRINT_PROFILE_PATH, 'utf8');

function scannerInfo(inkImprinterBack: string): string {
  return `(("Scanner","Ink Imprinter Front","Ink Imprinter Back"),("DeskPro 611","N/A","${inkImprinterBack}"))`;
}

function imageHeader(
  seqId: number,
  scanSide: number,
  endorserBackText?: string
): ImageHeader {
  return {
    seqId,
    streamId: 0,
    scanSide,
    resolution: 200,
    pixelsPerLine: 1700,
    lines: 2800,
    bytesPerLine: 1700,
    bitsPerPixel: 8,
    fileFormat: 4,
    compression: 0,
    doubleFeed: 0,
    output: OutputTray.First,
    blankPage: 0,
    integrity: 0,
    counters: [0, 0, 0, 0],
    endorserBackText,
  };
}

interface DoubleFedSheetOptions {
  endorserBackText?: string;
  output?: number;
}

function control(controlType: number, numData = 0, strData = ''): DaemonEvent {
  return { kind: 'control', controlType, numData, strData };
}

function sheetImages(seqId: number) {
  return ok({
    images: [
      { encoded: Buffer.from(`front ${seqId}`) },
      { encoded: Buffer.from(`back ${seqId}`) },
    ],
  });
}

function usbDevice(idVendor: number, idProduct: number): Device {
  return { deviceDescriptor: { idVendor, idProduct } } as unknown as Device;
}

/** A spawned mock daemon that tracks which of its commands the test has checked. */
class ScriptedDaemon {
  private readonly mock: MockScannerDaemon;
  private checked = 0;

  constructor(mock: MockScannerDaemon) {
    this.mock = mock;
  }

  async expectCommand(command: Command): Promise<void> {
    await vi.waitFor(() => {
      expect(this.mock.received.length).toBeGreaterThan(this.checked);
    }, WAIT_OPTIONS);
    expect(this.mock.received[this.checked]!.body).toEqual(command);
    this.checked += 1;
  }

  expectNoMoreCommands(): void {
    expect(this.mock.received).toHaveLength(this.checked);
  }

  respondOk(): void {
    this.mock.respondOk();
  }

  respondError(code: ErrorCodeName, message: string): void {
    this.mock.respondError(code, message);
  }

  respondScannerInfo(info: string): void {
    this.mock.respondScannerInfo(info);
  }

  /** Simulates the daemon process ending. */
  close(reason: string): void {
    this.mock.close(reason);
  }

  async expectConnect(): Promise<void> {
    this.mock.sendHello();
    await this.expectCommand({ kind: 'connect', appId: DESKPRO_APP_ID });
  }

  /** Answers an imprinter check's connect and scanner info, then its `exit`. */
  async expectImprinterCheck(inkImprinterBack: string): Promise<void> {
    await this.expectConnect();
    this.respondOk();
    await this.expectCommand({ kind: 'getScannerInfo' });
    this.respondScannerInfo(scannerInfo(inkImprinterBack));
    await this.expectExit();
  }

  async expectOpenSession(profile = PROFILE): Promise<void> {
    await this.expectConnect();
    this.respondOk();
    await this.expectCommand({ kind: 'setProfile', profile });
    this.respondOk();
    await this.expectCommand({ kind: 'setReady', ready: true });
    this.respondOk();
  }

  /** Answers the feeder check and, when the feeder is loaded, `scanStart`. */
  async expectStartScan({ feederLoaded = true } = {}): Promise<void> {
    await this.expectCommand({ kind: 'getStatus' });
    this.respondFeederStatus(feederLoaded);
    if (feederLoaded) {
      await this.expectCommand({ kind: 'scanStart' });
      this.respondOk();
    }
  }

  respondFeederStatus(feederLoaded: boolean): void {
    this.mock.respondStatus({
      state: ScannerState.Ready,
      operationalState: 1,
      imagesAvailable: 0,
      feederLoaded: feederLoaded ? 1 : 0,
      nextFeederLoaded: 0,
      feederSide: 0,
    });
  }

  sendEvent(event: DaemonEvent): void {
    this.mock.sendEvent(event);
  }

  sendSide(seqId: number, scanSide: number, endorserBackText?: string): void {
    this.mock.sendImage(
      imageHeader(seqId, scanSide, endorserBackText),
      Buffer.from(`${scanSide === ScanSide.Front ? 'front' : 'back'} ${seqId}`)
    );
  }

  sendDoubleFedSide(
    seqId: number,
    scanSide: number,
    { endorserBackText, output = OutputTray.Rear }: DoubleFedSheetOptions = {}
  ): void {
    this.mock.sendImage(
      {
        ...imageHeader(seqId, scanSide, endorserBackText),
        doubleFeed: 1,
        output,
      },
      Buffer.from(`double feed ${seqId}`)
    );
  }

  sendDoubleFedSheet(seqId: number, options?: DoubleFedSheetOptions): void {
    this.sendDoubleFedSide(seqId, ScanSide.Front, options);
    this.sendDoubleFedSide(seqId, ScanSide.Back, options);
  }

  sendSheet(seqId: number): void {
    this.sendSide(seqId, ScanSide.Front);
    this.sendSide(seqId, ScanSide.Back);
  }

  /** Reports the end of a batch the way the scanner does: feeder empty, then ready. */
  sendBatchEnd(): void {
    this.sendEvent(control(ControlType.Feeder, 0));
    this.sendEvent(control(ControlType.Status, ScannerState.Ready));
  }

  /** Answers `exit` the way `deskproctl` does: `ok`, then the process ends. */
  async expectExit(): Promise<void> {
    await this.expectCommand({ kind: 'exit' });
    this.respondOk();
    this.close('deskproctl exited with code 0, signal null');
  }
}

interface MockDaemons {
  readonly createClient: () => ScannerClient;
  count(): number;
  /** Waits for the next daemon the scanner spawns. */
  next(): Promise<ScriptedDaemon>;
}

/** Hands each client the scanner creates its own {@link ScriptedDaemon}, in spawn order. */
function createMockDaemons(): MockDaemons {
  const spawned: ScriptedDaemon[] = [];
  let claimed = 0;

  return {
    createClient() {
      const mock = createMockDaemon();
      spawned.push(new ScriptedDaemon(mock));
      return new ScannerClient(mock.transport);
    },

    count() {
      return spawned.length;
    },

    async next() {
      await vi.waitFor(() => {
        expect(spawned.length).toBeGreaterThan(claimed);
      }, WAIT_OPTIONS);
      const daemon = spawned[claimed]!;
      claimed += 1;
      return daemon;
    },
  };
}

function setUpScanner(options: Partial<DeskProBatchScannerOptions> = {}): {
  scanner: DeskProBatchScanner;
  daemons: MockDaemons;
} {
  const daemons = createMockDaemons();
  const scanner = new DeskProBatchScanner({
    createClient: daemons.createClient,
    logger: mockBaseLogger({ fn: vi.fn }),
    connectRetryDelayMs: 0,
    trailingImagesWaitMs: 0,
    ...options,
  });
  return { scanner, daemons };
}

test('attached based on detected USB devices', () => {
  const { scanner } = setUpScanner();

  isDeviceAttachedMock.mockReturnValue(true);
  expect(scanner.isAttached()).toEqual(true);

  isDeviceAttachedMock.mockReturnValue(false);
  expect(scanner.isAttached()).toEqual(false);

  const isDeskPro = isDeviceAttachedMock.mock.calls[0]![0];
  expect(
    isDeskPro(usbDevice(INOTEC_VENDOR_ID, INOTEC_DESKPRO_PRODUCT_ID))
  ).toEqual(true);
  expect(isDeskPro(usbDevice(INOTEC_VENDOR_ID, 0x0002))).toEqual(false);
  expect(isDeskPro(usbDevice(0x04c5, INOTEC_DESKPRO_PRODUCT_ID))).toEqual(
    false
  );
});

test('can eject double feeds', () => {
  expect(setUpScanner().scanner.canEjectDoubleFeeds()).toEqual(true);
});

test('imprinter is not detected while the scanner is not attached', async () => {
  isDeviceAttachedMock.mockReturnValue(false);
  const { scanner, daemons } = setUpScanner();
  await expect(scanner.isImprinterDetected()).resolves.toEqual(false);
  expect(daemons.count()).toEqual(0);
});

test.each([
  ['100 %', true],
  ['N/A', false],
])(
  'imprinter detection follows the back ink level %s',
  async (inkImprinterBack, detected) => {
    isDeviceAttachedMock.mockReturnValue(true);
    const { scanner, daemons } = setUpScanner();
    const check = scanner.isImprinterDetected();
    await (await daemons.next()).expectImprinterCheck(inkImprinterBack);
    await expect(check).resolves.toEqual(detected);
  }
);

test('imprinter detection reuses a recent check', async () => {
  isDeviceAttachedMock.mockReturnValue(true);
  const { scanner, daemons } = setUpScanner();
  const checks = [scanner.isImprinterDetected(), scanner.isImprinterDetected()];
  await (await daemons.next()).expectImprinterCheck('100 %');
  await expect(Promise.all(checks)).resolves.toEqual([true, true]);
  await expect(scanner.isImprinterDetected()).resolves.toEqual(true);
  expect(daemons.count()).toEqual(1);
});

test('imprinter detection checks again once the last check is stale', async () => {
  isDeviceAttachedMock.mockReturnValue(true);
  const { scanner, daemons } = setUpScanner({ imprinterCheckIntervalMs: 0 });
  for (const [inkImprinterBack, detected] of [
    ['100 %', true],
    ['N/A', false],
  ] as const) {
    const check = scanner.isImprinterDetected();
    await (await daemons.next()).expectImprinterCheck(inkImprinterBack);
    await expect(check).resolves.toEqual(detected);
  }
});

function expectImprinterCheckFailureLogged(
  logger: BaseLogger,
  reason: string
): void {
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ImprinterStatus,
    'system',
    {
      message: `Could not check for an imprinter cartridge: ${reason}`,
      disposition: 'failure',
    }
  );
}

test('imprinter is not detected when the scanner refuses the check', async () => {
  isDeviceAttachedMock.mockReturnValue(true);
  const logger = mockBaseLogger({ fn: vi.fn });
  const { scanner, daemons } = setUpScanner({ logger });
  const check = scanner.isImprinterDetected();
  const daemon = await daemons.next();
  await daemon.expectConnect();
  daemon.respondError('driver', 'ScannerConnect failed');
  await daemon.expectExit();
  await expect(check).resolves.toEqual(false);
  expect(daemons.count()).toEqual(1);
  expectImprinterCheckFailureLogged(logger, 'driver (ScannerConnect failed)');
});

test('imprinter detection retries while the scanner reports a lingering connection', async () => {
  isDeviceAttachedMock.mockReturnValue(true);
  const { scanner, daemons } = setUpScanner({ connectAttempts: 2 });
  const check = scanner.isImprinterDetected();
  const refused = await daemons.next();
  await refused.expectConnect();
  refused.respondError('scannerInUse', 'ScannerConnect failed');
  await refused.expectExit();
  await (await daemons.next()).expectImprinterCheck('100 %');
  await expect(check).resolves.toEqual(true);
});

test('imprinter detection keeps the last answer when a later check fails', async () => {
  isDeviceAttachedMock.mockReturnValue(true);
  const logger = mockBaseLogger({ fn: vi.fn });
  const { scanner, daemons } = setUpScanner({
    logger,
    connectAttempts: 1,
    imprinterCheckIntervalMs: 0,
  });
  const first = scanner.isImprinterDetected();
  await (await daemons.next()).expectImprinterCheck('100 %');
  await expect(first).resolves.toEqual(true);

  const second = scanner.isImprinterDetected();
  const refused = await daemons.next();
  await refused.expectConnect();
  refused.respondError('scannerInUse', 'ScannerConnect failed');
  await refused.expectExit();
  await expect(second).resolves.toEqual(true);
  expectImprinterCheckFailureLogged(
    logger,
    'scannerInUse (ScannerConnect failed)'
  );
});

test('imprinter detection keeps the last answer when the scanner info is unreadable', async () => {
  isDeviceAttachedMock.mockReturnValue(true);
  const logger = mockBaseLogger({ fn: vi.fn });
  const { scanner, daemons } = setUpScanner({
    logger,
    imprinterCheckIntervalMs: 0,
  });
  for (const [info, detected] of [
    ['', false],
    [scannerInfo('100 %'), true],
    ['', true],
  ] as const) {
    const check = scanner.isImprinterDetected();
    const daemon = await daemons.next();
    await daemon.expectConnect();
    daemon.respondOk();
    await daemon.expectCommand({ kind: 'getScannerInfo' });
    daemon.respondScannerInfo(info);
    await daemon.expectExit();
    await expect(check).resolves.toEqual(detected);
  }
  expectImprinterCheckFailureLogged(logger, 'unrecognized scanner info: ');
});

test('imprinter detection forgets the last answer once the scanner is detached', async () => {
  isDeviceAttachedMock.mockReturnValue(true);
  const { scanner, daemons } = setUpScanner();
  const check = scanner.isImprinterDetected();
  await (await daemons.next()).expectImprinterCheck('100 %');
  await expect(check).resolves.toEqual(true);

  isDeviceAttachedMock.mockReturnValue(false);
  await expect(scanner.isImprinterDetected()).resolves.toEqual(false);

  isDeviceAttachedMock.mockReturnValue(true);
  const recheck = scanner.isImprinterDetected();
  await (await daemons.next()).expectImprinterCheck('N/A');
  await expect(recheck).resolves.toEqual(false);
});

test('imprinter is not detected when the check does not answer', async () => {
  isDeviceAttachedMock.mockReturnValue(true);
  const logger = mockBaseLogger({ fn: vi.fn });
  const { scanner, daemons } = setUpScanner({ logger, setupTimeoutMs: 1 });
  const check = scanner.isImprinterDetected();
  await daemons.next();
  await expect(check).resolves.toEqual(false);
  expect(daemons.count()).toEqual(1);
  expectImprinterCheckFailureLogged(logger, 'DeskPro did not answer in time');
});

test('imprinter detection reports the last check while a batch is open', async () => {
  isDeviceAttachedMock.mockReturnValue(true);
  const { scanner, daemons } = setUpScanner({ imprinterCheckIntervalMs: 0 });
  const check = scanner.isImprinterDetected();
  await (await daemons.next()).expectImprinterCheck('100 %');
  await check;

  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();
  const daemon = await daemons.next();
  await expect(scanner.isImprinterDetected()).resolves.toEqual(true);
  await daemon.expectOpenSession();
  await daemon.expectStartScan({ feederLoaded: false });
  expect(await sheet).toEqual(NO_MORE_SHEETS);
  const ended = batch.endBatch();
  await daemon.expectExit();
  await ended;
  expect(daemons.count()).toEqual(2);
});

test('imprinter is not detected while a batch is open before any check', async () => {
  isDeviceAttachedMock.mockReturnValue(true);
  const { scanner, daemons } = setUpScanner();
  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();
  const daemon = await daemons.next();
  await expect(scanner.isImprinterDetected()).resolves.toEqual(false);
  await daemon.expectOpenSession();
  await daemon.expectStartScan({ feederLoaded: false });
  expect(await sheet).toEqual(NO_MORE_SHEETS);
  const ended = batch.endBatch();
  await daemon.expectExit();
  await ended;
  expect(daemons.count()).toEqual(1);
});

test('imprinter detection reuses the last check for a while after a batch ends', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  isDeviceAttachedMock.mockReturnValue(true);
  const { scanner, daemons } = setUpScanner({
    imprinterCheckIntervalMs: 1_000,
  });
  const check = scanner.isImprinterDetected();
  await (await daemons.next()).expectImprinterCheck('100 %');
  await check;

  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();
  const daemon = await daemons.next();
  await daemon.expectOpenSession();
  await daemon.expectStartScan({ feederLoaded: false });
  expect(await sheet).toEqual(NO_MORE_SHEETS);
  vi.advanceTimersByTime(5_000);
  const ended = batch.endBatch();
  await daemon.expectExit();
  await ended;

  await expect(scanner.isImprinterDetected()).resolves.toEqual(true);
  expect(daemons.count()).toEqual(2);

  vi.advanceTimersByTime(1_000);
  const recheck = scanner.isImprinterDetected();
  await (await daemons.next()).expectImprinterCheck('N/A');
  await expect(recheck).resolves.toEqual(false);
});

test('a batch waits for an imprinter check to finish before opening its session', async () => {
  isDeviceAttachedMock.mockReturnValue(true);
  const { scanner, daemons } = setUpScanner();
  const check = scanner.isImprinterDetected();
  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();
  const checkDaemon = await daemons.next();
  await checkDaemon.expectConnect();
  checkDaemon.respondOk();
  await checkDaemon.expectCommand({ kind: 'getScannerInfo' });
  expect(daemons.count()).toEqual(1);
  checkDaemon.respondScannerInfo(scannerInfo('100 %'));
  await checkDaemon.expectExit();
  await expect(check).resolves.toEqual(true);

  const daemon = await daemons.next();
  await daemon.expectOpenSession();
  await daemon.expectStartScan({ feederLoaded: false });
  expect(await sheet).toEqual(NO_MORE_SHEETS);
  const ended = batch.endBatch();
  await daemon.expectExit();
  await ended;
});

test('an imprinting batch sets the back imprinter text and counter and reports each audit ID', async () => {
  const { scanner, daemons } = setUpScanner();
  const batch = scanner.startBatch({ imprintIdPrefix: 'batch-1_0' });
  const firstSheet = batch.scanSheet();

  const daemon = await daemons.next();
  await daemon.expectConnect();
  daemon.respondOk();
  await daemon.expectCommand({
    kind: 'setProfile',
    profile: BACK_IMPRINT_PROFILE,
  });
  daemon.respondOk();
  await daemon.expectCommand({
    kind: 'setImprinterText',
    side: 'back',
    text: 'batch-1_0_%NMC4%%CNT1%',
  });
  daemon.respondOk();
  await daemon.expectCommand({ kind: 'setCounter', index: 0, value: 0 });
  daemon.respondOk();
  await daemon.expectCommand({ kind: 'setReady', ready: true });
  daemon.respondOk();
  await daemon.expectStartScan();
  daemon.sendEvent(control(ControlType.Status, ScannerState.Scanning));

  daemon.sendSide(1, ScanSide.Front, 'batch-1_0_0001');
  daemon.sendSide(1, ScanSide.Back, 'batch-1_0_0001');
  expect(await firstSheet).toEqual(
    ok({
      images: [
        { encoded: Buffer.from('front 1') },
        { encoded: Buffer.from('back 1') },
      ],
      ballotAuditId: 'batch-1_0_0001',
    })
  );

  daemon.sendBatchEnd();
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);
  await expectEndWithoutStopping(batch, daemon);
});

test('ending an imprinting batch logs the IDs imprinted on the sheets it drops', async () => {
  const logger = mockBaseLogger({ fn: vi.fn });
  const { scanner, daemons } = setUpScanner({ logger });
  const batch = scanner.startBatch({ imprintIdPrefix: 'batch-1_0' });
  const firstSheet = batch.scanSheet();
  const daemon = await daemons.next();
  await daemon.expectConnect();
  daemon.respondOk();
  await daemon.expectCommand({
    kind: 'setProfile',
    profile: BACK_IMPRINT_PROFILE,
  });
  daemon.respondOk();
  await daemon.expectCommand({
    kind: 'setImprinterText',
    side: 'back',
    text: 'batch-1_0_%NMC4%%CNT1%',
  });
  daemon.respondOk();
  await daemon.expectCommand({ kind: 'setCounter', index: 0, value: 0 });
  daemon.respondOk();
  await daemon.expectCommand({ kind: 'setReady', ready: true });
  daemon.respondOk();
  await daemon.expectStartScan();
  daemon.sendEvent(control(ControlType.Status, ScannerState.Scanning));
  daemon.sendSide(1, ScanSide.Front, 'batch-1_0_0001');
  daemon.sendSide(1, ScanSide.Back, 'batch-1_0_0001');
  expect(await firstSheet).toEqual(
    ok({
      images: [
        { encoded: Buffer.from('front 1') },
        { encoded: Buffer.from('back 1') },
      ],
      ballotAuditId: 'batch-1_0_0001',
    })
  );
  daemon.sendSide(2, ScanSide.Front, 'batch-1_0_0002');
  daemon.sendSide(2, ScanSide.Back, 'batch-1_0_0002');

  const ended = batch.endBatch();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.sendSide(3, ScanSide.Front, 'batch-1_0_0003');
  daemon.respondOk();
  await daemon.expectExit();
  await ended;
  expect(logger.log).toHaveBeenCalledWith(LogEventId.ScannerEvent, 'system', {
    message:
      'Dropped 2 imprinted sheet(s) the batch will not count; rescanning imprints a new ID.',
    droppedAuditIds: 'batch-1_0_0002,batch-1_0_0003',
  });
  daemon.expectNoMoreCommands();
});

test.each<['setImprinterText' | 'setCounter']>([
  ['setImprinterText'],
  ['setCounter'],
])('ends the session when %s is rejected', async (step) => {
  const { scanner, daemons } = setUpScanner();
  const sheet = scanner
    .startBatch({ imprintIdPrefix: 'batch-1_0' })
    .scanSheet();

  const daemon = await daemons.next();
  await daemon.expectConnect();
  daemon.respondOk();
  await daemon.expectCommand({
    kind: 'setProfile',
    profile: BACK_IMPRINT_PROFILE,
  });
  daemon.respondOk();
  await daemon.expectCommand({
    kind: 'setImprinterText',
    side: 'back',
    text: 'batch-1_0_%NMC4%%CNT1%',
  });
  if (step === 'setCounter') {
    daemon.respondOk();
    await daemon.expectCommand({ kind: 'setCounter', index: 0, value: 0 });
  }
  daemon.respondError('driver', `${step} failed`);
  await daemon.expectExit();

  expect(await sheet).toEqual(
    err({
      code: 'scan_failed',
      message: `DeskPro ${step} failed: ${step} failed`,
    })
  );
});

test('opens a session for the batch and ends it once the feed ends', async () => {
  const { scanner, daemons } = setUpScanner();
  const batch = scanner.startBatch();

  const firstSheet = batch.scanSheet();
  const daemon = await daemons.next();
  await daemon.expectOpenSession();
  await daemon.expectStartScan({ feederLoaded: false });
  expect(await firstSheet).toEqual(NO_MORE_SHEETS);

  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);
  expect(daemons.count()).toEqual(1);
  await daemon.expectExit();

  await expectEndOfClosedSession(batch, daemon);
});

test('each batch gets its own session', async () => {
  const { scanner, daemons } = setUpScanner();

  for (let i = 0; i < 2; i += 1) {
    const batch = scanner.startBatch();
    const sheet = batch.scanSheet();
    const daemon = await daemons.next();
    await daemon.expectOpenSession();
    await daemon.expectStartScan({ feederLoaded: false });
    expect(await sheet).toEqual(NO_MORE_SHEETS);
    const ended = batch.endBatch();
    await daemon.expectExit();
    await ended;
  }

  expect(daemons.count()).toEqual(2);
});

test('ending a batch that never scanned starts no session', async () => {
  const createClient = vi.fn<() => ScannerClient>();
  const scanner = new DeskProBatchScanner({
    createClient,
    logger: mockBaseLogger({ fn: vi.fn }),
  });
  await scanner.startBatch().endBatch();
  expect(createClient).not.toHaveBeenCalled();
});

test('retries with a fresh daemon while the scanner reports a lingering connection', async () => {
  const { scanner, daemons } = setUpScanner();
  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();

  const refused = await daemons.next();
  await refused.expectConnect();
  refused.respondError(
    'scannerInUse',
    'ScannerConnect failed: Scanner already connected'
  );
  await refused.expectExit();

  const daemon = await daemons.next();
  await daemon.expectOpenSession();
  await daemon.expectStartScan({ feederLoaded: false });
  expect(await sheet).toEqual(NO_MORE_SHEETS);

  const ended = batch.endBatch();
  await daemon.expectExit();
  await ended;
});

test('gives up once the connect attempts run out', async () => {
  const { scanner, daemons } = setUpScanner({ connectAttempts: 2 });
  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();

  for (let i = 0; i < 2; i += 1) {
    const daemon = await daemons.next();
    await daemon.expectConnect();
    daemon.respondError(
      'scannerInUse',
      'ScannerConnect failed: Scanner already connected'
    );
    await daemon.expectExit();
  }

  expect(await sheet).toEqual(
    err({
      code: 'scan_failed',
      message:
        'DeskPro connect failed: ScannerConnect failed: Scanner already connected',
    })
  );
  await batch.endBatch();
  expect(daemons.count()).toEqual(2);
});

test.each<[ErrorCodeName, string, BatchScannerError['code']]>([
  ['driverUnavailable', 'libinoapi.so not found', 'scan_failed'],
  [
    'alreadyConnected',
    'a Driver is already connected in this process',
    'scan_failed',
  ],
  ['scannerErrorActive', 'Error active on scanner', 'error_active'],
])('does not retry a %s connect error', async (code, message, errorCode) => {
  const { scanner, daemons } = setUpScanner();
  const sheet = scanner.startBatch().scanSheet();

  const daemon = await daemons.next();
  await daemon.expectConnect();
  daemon.respondError(code, message);
  await daemon.expectExit();

  expect(await sheet).toEqual(
    err({ code: errorCode, message: `DeskPro connect failed: ${message}` })
  );
  expect(daemons.count()).toEqual(1);
});

test('reports a scanner that cannot connect because it is no longer attached as disconnected', async () => {
  const { scanner, daemons } = setUpScanner();
  const sheet = scanner.startBatch().scanSheet();

  const daemon = await daemons.next();
  await daemon.expectConnect();
  isDeviceAttachedMock.mockReturnValue(false);
  daemon.respondError(
    'driver',
    'ScannerConnect failed: ERR_FX3 (21): No FX3 USB device found attached to the CyUsb driver'
  );
  await daemon.expectExit();

  expect(await sheet).toEqual(
    err({
      code: 'disconnected',
      message:
        'DeskPro connect failed: ScannerConnect failed: ERR_FX3 (21): No FX3 USB device found attached to the CyUsb driver',
    })
  );
});

test('reports a scanner that does not answer setup because it is no longer attached as disconnected', async () => {
  const { scanner, daemons } = setUpScanner({ setupTimeoutMs: 10 });
  const sheet = scanner.startBatch().scanSheet();

  const daemon = await daemons.next();
  await daemon.expectConnect();
  isDeviceAttachedMock.mockReturnValue(false);

  expect(await sheet).toEqual(
    err({
      code: 'disconnected',
      message: 'DeskPro did not respond during setup',
    })
  );
});

test('kills a daemon that dies before saying hello', async () => {
  const { scanner, daemons } = setUpScanner();
  const sheet = scanner.startBatch().scanSheet();

  const daemon = await daemons.next();
  daemon.close('deskproctl exited with code 1, signal null');

  expect(await sheet).toEqual(
    err({
      code: 'scan_failed',
      message:
        'DeskPro connect failed: deskproctl exited with code 1, signal null',
    })
  );
  daemon.expectNoMoreCommands();
});

test('ends the session when the profile is rejected', async () => {
  const { scanner, daemons } = setUpScanner();
  const sheet = scanner.startBatch().scanSheet();

  const daemon = await daemons.next();
  await daemon.expectConnect();
  daemon.respondOk();
  await daemon.expectCommand({ kind: 'setProfile', profile: PROFILE });
  daemon.respondError('driver', 'SetScannerSetup failed (504)');
  await daemon.expectExit();

  expect(await sheet).toEqual(
    err({
      code: 'scan_failed',
      message: 'DeskPro setProfile failed: SetScannerSetup failed (504)',
    })
  );
});

test('ends the session when the scanner will not get ready', async () => {
  const { scanner, daemons } = setUpScanner();
  const sheet = scanner.startBatch().scanSheet();

  const daemon = await daemons.next();
  await daemon.expectConnect();
  daemon.respondOk();
  await daemon.expectCommand({ kind: 'setProfile', profile: PROFILE });
  daemon.respondOk();
  await daemon.expectCommand({ kind: 'setReady', ready: true });
  daemon.respondError('notConnected', 'scanner not connected');
  await daemon.expectExit();

  expect(await sheet).toEqual(
    err({
      code: 'scan_failed',
      message: 'DeskPro setReady failed: scanner not connected',
    })
  );
});

test('kills the daemon when it cannot exit cleanly', async () => {
  const { scanner, daemons } = setUpScanner();
  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();

  const daemon = await daemons.next();
  await daemon.expectOpenSession();
  await daemon.expectStartScan({ feederLoaded: false });
  expect(await sheet).toEqual(NO_MORE_SHEETS);

  const ended = batch.endBatch();
  await daemon.expectCommand({ kind: 'exit' });
  daemon.respondError('other', 'exit failed');
  await ended;
});

test('kills the daemon when it does not answer exit in time', async () => {
  const { scanner, daemons } = setUpScanner({ exitTimeoutMs: 1 });
  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();

  const daemon = await daemons.next();
  await daemon.expectOpenSession();
  await daemon.expectStartScan({ feederLoaded: false });
  expect(await sheet).toEqual(NO_MORE_SHEETS);

  const ended = batch.endBatch();
  await daemon.expectCommand({ kind: 'exit' });
  await ended;
});

test('kills the daemon when it answers exit but does not go in time', async () => {
  const { scanner, daemons } = setUpScanner({ exitTimeoutMs: 1 });
  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();

  const daemon = await daemons.next();
  await daemon.expectOpenSession();
  await daemon.expectStartScan({ feederLoaded: false });
  expect(await sheet).toEqual(NO_MORE_SHEETS);

  const ended = batch.endBatch();
  await daemon.expectCommand({ kind: 'exit' });
  daemon.respondOk();
  await ended;
});

test('kills a daemon that never says hello', async () => {
  const { scanner, daemons } = setUpScanner({ setupTimeoutMs: 1 });
  const sheet = scanner.startBatch().scanSheet();

  const daemon = await daemons.next();

  expect(await sheet).toEqual(
    err({
      code: 'scan_failed',
      message: 'DeskPro did not respond during setup',
    })
  );
  daemon.expectNoMoreCommands();
  expect(daemons.count()).toEqual(1);
});

test('kills a daemon that never answers a setup command', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { scanner, daemons } = setUpScanner({ setupTimeoutMs: 30_000 });
  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();

  const daemon = await daemons.next();
  await daemon.expectConnect();
  daemon.respondOk();
  await daemon.expectCommand({ kind: 'setProfile', profile: PROFILE });
  await vi.advanceTimersByTimeAsync(30_000);

  expect(await sheet).toEqual(
    err({
      code: 'scan_failed',
      message: 'DeskPro did not respond during setup',
    })
  );
  await batch.endBatch();
  daemon.expectNoMoreCommands();
});

async function startFeeding(
  options: Partial<DeskProBatchScannerOptions> = {},
  scanOptions: ScanOptions = {}
): Promise<{
  batch: BatchControl;
  daemon: ScriptedDaemon;
  firstSheet: ReturnType<BatchControl['scanSheet']>;
}> {
  const { scanner, daemons } = setUpScanner(options);
  const batch = scanner.startBatch(scanOptions);
  const firstSheet = batch.scanSheet();
  const daemon = await daemons.next();
  await daemon.expectOpenSession(
    scanOptions.ejectDoubleFeeds ? withDoubleFeedEjection(PROFILE) : PROFILE
  );
  await daemon.expectStartScan();
  daemon.sendEvent(control(ControlType.Status, ScannerState.Scanning));
  return { batch, daemon, firstSheet };
}

async function expectEndWithoutStopping(
  batch: BatchControl,
  daemon: ScriptedDaemon
): Promise<void> {
  const ended = batch.endBatch();
  await daemon.expectExit();
  await ended;
  daemon.expectNoMoreCommands();
}

async function expectEndOfClosedSession(
  batch: BatchControl,
  daemon: ScriptedDaemon
): Promise<void> {
  await batch.endBatch();
  daemon.expectNoMoreCommands();
}

async function expectEndAfterStopping(
  batch: BatchControl,
  daemon: ScriptedDaemon
): Promise<void> {
  const ended = batch.endBatch();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondOk();
  await daemon.expectExit();
  await ended;
  daemon.expectNoMoreCommands();
}

test('pairs each sheet’s sides and ends once the feeder is empty and the scanner ready', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();

  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  daemon.sendSide(2, ScanSide.Back);
  daemon.sendEvent(control(ControlType.Feeder, 0));
  daemon.sendSide(2, ScanSide.Front);
  expect(await batch.scanSheet()).toEqual(sheetImages(2));

  daemon.sendEvent(control(ControlType.Status, ScannerState.Ready));
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);

  await expectEndWithoutStopping(batch, daemon);
});

test('also ends when the scanner goes ready before reporting the feeder empty', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();

  daemon.sendSheet(1);
  daemon.sendEvent(control(ControlType.Status, ScannerState.Ready));
  daemon.sendEvent(control(ControlType.Feeder, 0));
  expect(await firstSheet).toEqual(sheetImages(1));
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);

  await expectEndWithoutStopping(batch, daemon);
});

test('waits briefly for trailing images once the batch looks finished', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { batch, daemon, firstSheet } = await startFeeding({
    trailingImagesWaitMs: 1_000,
  });

  daemon.sendBatchEnd();
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  const end = batch.scanSheet();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await end).toEqual(NO_MORE_SHEETS);

  await expectEndWithoutStopping(batch, daemon);
});

test('logs an image that arrives after the feed has ended', async () => {
  const logger = mockBaseLogger({ fn: vi.fn });
  const { batch, daemon, firstSheet } = await startFeeding({ logger });
  daemon.sendBatchEnd();
  expect(await firstSheet).toEqual(NO_MORE_SHEETS);

  daemon.sendSide(1, ScanSide.Front, 'X_0001');
  await vi.waitFor(() => {
    expect(logger.log).toHaveBeenCalledWith(LogEventId.ScannerEvent, 'system', {
      message:
        'DeskPro sent an image of sheet 1 after the feed ended; the batch will not count it.',
      disposition: 'failure',
      ballotAuditId: 'X_0001',
    });
  }, WAIT_OPTIONS);

  await expectEndWithoutStopping(batch, daemon);
});

test('ignores events that do not bear on the batch', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();

  daemon.sendEvent({ kind: 'log', message: 'hello' });
  daemon.sendEvent(control(ControlType.Error, 0));
  daemon.sendEvent(control(CTYPE_FEEDERNEXT, 0, 'Next feeder empty'));
  daemon.sendEvent(control(ControlType.Status, ScannerState.Ready));
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  daemon.sendBatchEnd();
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);
  daemon.sendSheet(2);
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);

  await expectEndWithoutStopping(batch, daemon);
});

test('stops the scan when the batch ends while the scanner is feeding', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  const ended = batch.endBatch();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondOk();
  await daemon.expectExit();
  await ended;
});

test('kills the daemon when the scanner does not stop feeding in time', async () => {
  const { batch, daemon, firstSheet } = await startFeeding({
    exitTimeoutMs: 1,
  });
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  expect(await finished).toEqual(
    err({
      code: 'scan_failed',
      message: 'DeskPro did not stop feeding when asked',
    })
  );

  await batch.endBatch();
  daemon.expectNoMoreCommands();
});

test('finishing the feed tolerates a refused stop once the feeder is empty', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { batch, daemon, firstSheet } = await startFeeding({
    trailingImagesWaitMs: 1_000,
  });
  daemon.sendSheet(1);
  daemon.sendBatchEnd();
  expect(await firstSheet).toEqual(sheetImages(1));

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondError('other', 'not scanning');
  await vi.advanceTimersByTimeAsync(1_000);
  await daemon.expectExit();
  expect(await finished).toEqual(ok({ doubleFed: false }));

  await expectEndOfClosedSession(batch, daemon);
});

const JAMMED = err({
  code: 'jammed',
  message: `DeskPro reported scan error ${ControlType.ScanErrorPaperJam} (scanner code 237)`,
});

test('stops the scanner and ends the session as soon as the feed fails', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));
  daemon.sendEvent(control(ControlType.ScanErrorPaperJam, 0, '237'));

  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondOk();
  await daemon.expectExit();
  expect(await batch.scanSheet()).toEqual(JAMMED);

  await expectEndOfClosedSession(batch, daemon);
});

test('finishing the feed tolerates a refused stop after the feed has failed', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));
  daemon.sendEvent(control(ControlType.ScanErrorPaperJam, 0, '237'));

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondError('other', 'scanner error active');
  await daemon.expectExit();
  expect(await finished).toEqual(JAMMED);

  await expectEndOfClosedSession(batch, daemon);
});

test('kills the daemon when the scanner refuses to stop at the end of the batch', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  const ended = batch.endBatch();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondError('other', 'stop failed');
  await ended;
  daemon.expectNoMoreCommands();
});

test('stops a scanner that starts feeding after the feed has already failed', async () => {
  const { scanner, daemons } = setUpScanner();
  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();
  const daemon = await daemons.next();
  await daemon.expectOpenSession();
  await daemon.expectCommand({ kind: 'getStatus' });
  daemon.respondFeederStatus(true);
  await daemon.expectCommand({ kind: 'scanStart' });
  daemon.sendEvent(control(ControlType.Error, 56, 'short packet'));
  daemon.respondOk();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondOk();

  expect(await sheet).toEqual(
    err({
      code: 'scan_failed',
      message: 'DeskPro driver error: short packet',
    })
  );
  await expectEndWithoutStopping(batch, daemon);
});

test('ends normally when the batch ends before the scanner acknowledges starting it', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { scanner, daemons } = setUpScanner({ trailingImagesWaitMs: 1_000 });
  const batch = scanner.startBatch();
  const firstSheet = batch.scanSheet();
  const daemon = await daemons.next();
  await daemon.expectOpenSession();
  await daemon.expectCommand({ kind: 'getStatus' });
  daemon.respondFeederStatus(true);
  await daemon.expectCommand({ kind: 'scanStart' });
  daemon.sendEvent(control(ControlType.Status, ScannerState.Scanning));
  daemon.sendBatchEnd();
  daemon.respondOk();
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  const end = batch.scanSheet();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await end).toEqual(NO_MORE_SHEETS);

  await expectEndWithoutStopping(batch, daemon);
});

test('keeps feeding when the scanner resumes before acknowledging starting', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { scanner, daemons } = setUpScanner({ trailingImagesWaitMs: 1_000 });
  const batch = scanner.startBatch();
  const firstSheet = batch.scanSheet();
  const daemon = await daemons.next();
  await daemon.expectOpenSession();
  await daemon.expectCommand({ kind: 'getStatus' });
  daemon.respondFeederStatus(true);
  await daemon.expectCommand({ kind: 'scanStart' });
  daemon.sendEvent(control(ControlType.Status, ScannerState.Scanning));
  daemon.sendBatchEnd();
  daemon.sendEvent(control(ControlType.Status, ScannerState.Scanning));
  daemon.respondOk();
  await vi.advanceTimersByTimeAsync(1_000);
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  const end = batch.scanSheet();
  daemon.sendBatchEnd();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await end).toEqual(NO_MORE_SHEETS);

  await expectEndWithoutStopping(batch, daemon);
});

test('fails when the scanner errors at the end of the batch before acknowledging starting it', async () => {
  const { scanner, daemons } = setUpScanner();
  const batch = scanner.startBatch();
  const firstSheet = batch.scanSheet();
  const daemon = await daemons.next();
  await daemon.expectOpenSession();
  await daemon.expectCommand({ kind: 'getStatus' });
  daemon.respondFeederStatus(true);
  await daemon.expectCommand({ kind: 'scanStart' });
  daemon.sendEvent(control(ControlType.Status, ScannerState.Scanning));
  daemon.sendBatchEnd();
  daemon.sendEvent(control(ControlType.ScanErrorPaperJam, 0, '237'));
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondOk();
  daemon.respondOk();
  expect(await firstSheet).toEqual(JAMMED);
  await daemon.expectExit();

  await expectEndOfClosedSession(batch, daemon);
});

test('ignores the end of the batch and later images once the feed has failed', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));
  daemon.sendEvent(control(ControlType.ScanErrorPaperJam, 0, '237'));
  daemon.sendBatchEnd();
  daemon.sendSheet(2);

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondOk();
  await daemon.expectExit();
  expect(await finished).toEqual(JAMMED);

  await expectEndOfClosedSession(batch, daemon);
});

test('finishing the feed stops the scanner but returns the sheets it already fed', async () => {
  const { batch, daemon, firstSheet } = await startFeeding({
    trailingImagesWaitMs: 0,
  });
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));
  daemon.sendSheet(2);

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.sendSheet(3);
  daemon.respondOk();
  await daemon.expectExit();
  expect(await finished).toEqual(ok({ doubleFed: false }));
  expect(batch.finishFeeding?.()).toEqual(finished);

  expect(await batch.scanSheet()).toEqual(sheetImages(2));
  expect(await batch.scanSheet()).toEqual(sheetImages(3));
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);

  await expectEndOfClosedSession(batch, daemon);
});

test('finishing the feed fails on a sheet the scanner sent only one side of', async () => {
  const { batch, daemon, firstSheet } = await startFeeding({
    trailingImagesWaitMs: 0,
  });
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.sendSide(2, ScanSide.Front);
  daemon.respondOk();
  await daemon.expectExit();
  expect(await finished).toEqual(ok({ doubleFed: false }));
  expect(await batch.scanSheet()).toEqual(
    err({
      code: 'scan_failed',
      message: 'DeskPro sent only one side of sheet 2',
    })
  );

  await expectEndOfClosedSession(batch, daemon);
});

test('ending a finished feed drops the sheets not yet returned', async () => {
  const { batch, daemon, firstSheet } = await startFeeding({
    trailingImagesWaitMs: 0,
  });
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));
  daemon.sendSheet(2);
  daemon.sendSheet(3);

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondOk();
  await daemon.expectExit();
  expect(await finished).toEqual(ok({ doubleFed: false }));
  expect(await batch.scanSheet()).toEqual(sheetImages(2));

  await expectEndOfClosedSession(batch, daemon);
});

test('finishing the feed once the scanner has finished still returns the sheets it fed', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { batch, daemon, firstSheet } = await startFeeding({
    trailingImagesWaitMs: 1_000,
  });
  daemon.sendSheet(1);
  daemon.sendSheet(2);
  daemon.sendBatchEnd();
  expect(await firstSheet).toEqual(sheetImages(1));
  await vi.advanceTimersByTimeAsync(1_000);
  await daemon.expectExit();

  expect(await batch.finishFeeding?.()).toEqual(ok({ doubleFed: false }));
  expect(await batch.scanSheet()).toEqual(sheetImages(2));
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);

  await expectEndOfClosedSession(batch, daemon);
});

test('kills the daemon when the scanner refuses to finish feeding', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondError('other', 'stop failed');
  expect(await finished).toEqual(
    err({
      code: 'scan_failed',
      message: 'DeskPro did not stop feeding when asked',
    })
  );
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);

  await batch.endBatch();
  daemon.expectNoMoreCommands();
});

test('finishing the feed returns sheets that start feeding after it', async () => {
  const { batch, daemon, firstSheet } = await startFeeding({
    trailingImagesWaitMs: 0,
  });
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));
  daemon.sendSide(2, ScanSide.Front);

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.sendSide(2, ScanSide.Back);
  daemon.sendSheet(3);
  daemon.respondOk();
  await daemon.expectExit();
  expect(await finished).toEqual(ok({ doubleFed: false }));

  expect(await batch.scanSheet()).toEqual(sheetImages(2));
  expect(await batch.scanSheet()).toEqual(sheetImages(3));
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);

  await expectEndOfClosedSession(batch, daemon);
});

test('finishing the feed still counts an ejected double-fed sheet', async () => {
  const onDoubleFeedEjected = vi.fn();
  const { batch, daemon, firstSheet } = await startFeeding(
    { trailingImagesWaitMs: 0 },
    { ejectDoubleFeeds: true, onDoubleFeedEjected }
  );
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.sendDoubleFedSheet(2);
  daemon.respondOk();
  await daemon.expectExit();
  expect(await finished).toEqual(ok({ doubleFed: false }));
  expect(onDoubleFeedEjected).toHaveBeenCalledTimes(1);
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);

  await expectEndOfClosedSession(batch, daemon);
});

test('finishing the feed reports a double feed the scanner stopped for', async () => {
  const { batch, daemon, firstSheet } = await startFeeding({
    trailingImagesWaitMs: 0,
  });
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));
  daemon.sendSheet(2);
  daemon.sendDoubleFedSheet(3);
  expect(await batch.scanSheet()).toEqual(sheetImages(2));
  expect(await batch.scanSheet()).toEqual(
    err({ code: 'double_feed', message: 'DeskPro reported double-fed sheet 3' })
  );

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondOk();
  await daemon.expectExit();
  expect(await finished).toEqual(ok({ doubleFed: true }));

  await expectEndOfClosedSession(batch, daemon);
});

test('finishing the feed before it starts ends the batch without a session', async () => {
  const { scanner, daemons } = setUpScanner();
  const batch = scanner.startBatch();

  expect(await batch.finishFeeding?.()).toEqual(ok({ doubleFed: false }));
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);
  await batch.endBatch();
  expect(daemons.count()).toEqual(0);
});

test('finishing the feed after the session failed to open leaves the error to the scan', async () => {
  const { scanner, daemons } = setUpScanner({ connectAttempts: 1 });
  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();
  const daemon = await daemons.next();
  await daemon.expectConnect();
  daemon.respondError('scannerInUse', 'Scanner already connected');
  await daemon.expectExit();

  expect(await sheet).toEqual(
    err({
      code: 'scan_failed',
      message: 'DeskPro connect failed: Scanner already connected',
    })
  );
  expect(await batch.finishFeeding?.()).toEqual(ok({ doubleFed: false }));
  await batch.endBatch();
});

test.each<[string, number, string, BatchScannerError['code']]>([
  ['an interlock', ControlType.ScanErrorInterlock, '263', 'cover_open'],
  ['a jam', ControlType.ScanErrorPaperJam, '263', 'jammed'],
  ['a double feed', ControlType.ScanErrorDoubleFeed, '263', 'double_feed'],
  ['paper inside', ControlType.ScanErrorPaperInside, '263', 'scan_failed'],
  ['an unknown scan error', ControlType.ScanErrorUnknown, '263', 'scan_failed'],
  ['a staple', ControlType.ScanErrorUnknown, '244', 'staple_detected'],
  ['a quick stop', ControlType.ScanErrorUnknown, '222', 'stopped_on_scanner'],
])(
  'delivers sheets scanned before %s, then the error',
  async (_name, controlType, scannerCode, code) => {
    const { batch, daemon, firstSheet } = await startFeeding();

    daemon.sendSheet(1);
    daemon.sendSide(2, ScanSide.Front);
    daemon.sendEvent(control(controlType, 0, scannerCode));
    expect(await firstSheet).toEqual(sheetImages(1));
    expect(await batch.scanSheet()).toEqual(
      err({
        code,
        message: `DeskPro reported scan error ${controlType} (scanner code ${scannerCode})`,
      })
    );

    await expectEndAfterStopping(batch, daemon);
  }
);

test.each<[string, (daemon: ScriptedDaemon) => void, string]>([
  [
    'the scanner is lost',
    (daemon) =>
      daemon.sendEvent({ kind: 'disconnected', message: 'read error 50' }),
    'DeskPro disconnected: read error 50',
  ],
  [
    'an image is too large',
    (daemon) =>
      daemon.sendEvent({
        kind: 'oversizedImage',
        seqId: 1,
        scanSide: ScanSide.Front,
        size: 2 ** 30,
      }),
    'DeskPro sent an unusable image (oversizedImage)',
  ],
  [
    'an image cannot be read',
    (daemon) => daemon.sendEvent({ kind: 'incompatibleImage', size: 12 }),
    'DeskPro sent an unusable image (incompatibleImage)',
  ],
  [
    'the driver reports an error',
    (daemon) => daemon.sendEvent(control(ControlType.Error, 57, 'bad CRC')),
    'DeskPro driver error: bad CRC',
  ],
  [
    'an image has an unknown side',
    (daemon) => daemon.sendSide(1, 7),
    'DeskPro sent an image for unknown side 7',
  ],
])('fails the batch when %s', async (_name, act, message) => {
  const { batch, daemon, firstSheet } = await startFeeding();

  act(daemon);
  expect(await firstSheet).toEqual(err({ code: 'scan_failed', message }));

  await expectEndAfterStopping(batch, daemon);
});

const INOSID =
  "ERR_DO_WRONG_INOSID (53): inoSID of the received Data Object didn't match";

test('sends double-fed sheets to the rear output tray and keeps feeding without counting them', async () => {
  const logger = mockBaseLogger({ fn: vi.fn });
  const onDoubleFeedEjected = vi.fn();
  const { batch, daemon, firstSheet } = await startFeeding(
    { logger },
    { ejectDoubleFeeds: true, onDoubleFeedEjected }
  );

  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  daemon.sendDoubleFedSheet(2, { endorserBackText: 'X_0002' });
  daemon.sendSheet(3);
  expect(await batch.scanSheet()).toEqual(sheetImages(3));
  expect(onDoubleFeedEjected).toHaveBeenCalledTimes(1);
  expect(logger.log).toHaveBeenCalledWith(LogEventId.ScannerEvent, 'system', {
    message:
      'DeskPro sent double-fed sheet 2 to the rear output tray; the batch will not count it.',
    outputTray: OutputTray.Rear,
    ballotAuditId: 'X_0002',
  });

  daemon.sendBatchEnd();
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);
  await expectEndWithoutStopping(batch, daemon);
});

test('does not count a double-fed sheet the scanner stops for', async () => {
  const logger = mockBaseLogger({ fn: vi.fn });
  const onDoubleFeedEjected = vi.fn();
  const { batch, daemon, firstSheet } = await startFeeding(
    { logger },
    { onDoubleFeedEjected }
  );

  daemon.sendDoubleFedSheet(1);
  daemon.sendEvent(control(ControlType.ScanErrorDoubleFeed, 1, '221'));
  expect(await firstSheet).toEqual(
    err({
      code: 'double_feed',
      message: 'DeskPro reported double-fed sheet 1',
    })
  );
  expect(onDoubleFeedEjected).not.toHaveBeenCalled();
  expect(logger.log).toHaveBeenCalledWith(LogEventId.ScannerEvent, 'system', {
    message:
      'DeskPro reported double-fed sheet 1; the batch will not count it.',
    outputTray: OutputTray.Rear,
  });

  await expectEndAfterStopping(batch, daemon);
});

test('returns the sheets fed before a double feed, then the double feed', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();

  daemon.sendSheet(1);
  daemon.sendSheet(2);
  daemon.sendDoubleFedSheet(3);
  daemon.sendSheet(4);
  expect(await firstSheet).toEqual(sheetImages(1));
  expect(await batch.scanSheet()).toEqual(sheetImages(2));
  expect(await batch.scanSheet()).toEqual(
    err({ code: 'double_feed', message: 'DeskPro reported double-fed sheet 3' })
  );

  await expectEndAfterStopping(batch, daemon);
});

test('stops for a double-fed sheet that goes to the front output tray', async () => {
  const onDoubleFeedEjected = vi.fn();
  const { batch, daemon, firstSheet } = await startFeeding(
    {},
    { ejectDoubleFeeds: true, onDoubleFeedEjected }
  );

  daemon.sendDoubleFedSheet(1, { output: OutputTray.First });
  expect(await firstSheet).toEqual(
    err({ code: 'double_feed', message: 'DeskPro reported double-fed sheet 1' })
  );
  expect(onDoubleFeedEjected).not.toHaveBeenCalled();

  await expectEndAfterStopping(batch, daemon);
});

test('drops both sides of a sheet when only one is flagged as double-fed', async () => {
  const onDoubleFeedEjected = vi.fn();
  const { batch, daemon, firstSheet } = await startFeeding(
    {},
    { ejectDoubleFeeds: true, onDoubleFeedEjected }
  );

  daemon.sendSide(1, ScanSide.Front);
  daemon.sendDoubleFedSide(1, ScanSide.Back);
  daemon.sendDoubleFedSide(2, ScanSide.Front);
  daemon.sendSide(2, ScanSide.Back);
  daemon.sendSheet(3);
  expect(await firstSheet).toEqual(sheetImages(3));
  expect(onDoubleFeedEjected).toHaveBeenCalledTimes(2);

  daemon.sendBatchEnd();
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);
  await expectEndWithoutStopping(batch, daemon);
});

test('counts a double-fed sheet ejected after the feed has failed', async () => {
  const onDoubleFeedEjected = vi.fn();
  const { batch, daemon, firstSheet } = await startFeeding(
    {},
    { ejectDoubleFeeds: true, onDoubleFeedEjected }
  );

  daemon.sendEvent(control(ControlType.Error, 53, INOSID));
  expect(await firstSheet).toEqual(
    err({ code: 'scan_failed', message: `DeskPro driver error: ${INOSID}` })
  );
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.sendDoubleFedSheet(1);
  daemon.respondOk();
  await vi.waitFor(() => expect(onDoubleFeedEjected).toHaveBeenCalledTimes(1));

  await expectEndWithoutStopping(batch, daemon);
});

test('finishing the feed skips an ejected double-fed sheet but returns the rest', async () => {
  const onDoubleFeedEjected = vi.fn();
  const { batch, daemon, firstSheet } = await startFeeding(
    { trailingImagesWaitMs: 0 },
    { ejectDoubleFeeds: true, onDoubleFeedEjected }
  );
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));
  daemon.sendSheet(2);
  daemon.sendDoubleFedSheet(3);
  daemon.sendSide(4, ScanSide.Front);

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.sendSide(4, ScanSide.Back);
  daemon.respondOk();
  await daemon.expectExit();
  expect(await finished).toEqual(ok({ doubleFed: false }));
  expect(onDoubleFeedEjected).toHaveBeenCalledTimes(1);
  expect(await batch.scanSheet()).toEqual(sheetImages(2));
  expect(await batch.scanSheet()).toEqual(sheetImages(4));
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);

  await expectEndOfClosedSession(batch, daemon);
});

test('stops the scanner as soon as the feed fails so it feeds no more sheets', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  daemon.sendEvent(control(ControlType.Error, 53, INOSID));
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.sendSheet(2);
  daemon.respondOk();
  expect(await batch.scanSheet()).toEqual(
    err({ code: 'scan_failed', message: `DeskPro driver error: ${INOSID}` })
  );

  await expectEndWithoutStopping(batch, daemon);
});

test('logs the driver’s latest log lines when the batch fails', async () => {
  const logger = mockBaseLogger({ fn: vi.fn });
  const { batch, daemon, firstSheet } = await startFeeding({ logger });
  for (let line = 1; line <= DRIVER_LOG_TAIL_LINES + 1; line += 1) {
    daemon.sendEvent({ kind: 'log', message: `line ${line}` });
  }
  daemon.sendEvent(control(ControlType.Error, 53, INOSID));

  expect(await firstSheet).toEqual(
    err({ code: 'scan_failed', message: `DeskPro driver error: ${INOSID}` })
  );
  expect(logger.log).toHaveBeenCalledWith(LogEventId.ScannerEvent, 'system', {
    message: `DeskPro driver log before the batch failed (DeskPro driver error: ${INOSID})`,
    driverLog: range(2, DRIVER_LOG_TAIL_LINES + 2)
      .map((line) => `line ${line}`)
      .join('\n'),
  });
  await expectEndAfterStopping(batch, daemon);
});

test('fails the batch when the daemon exits mid-batch', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();

  daemon.close('deskproctl exited with code 3, signal null');
  expect(await firstSheet).toEqual(
    err({
      code: 'scan_failed',
      message:
        'DeskPro daemon exited: deskproctl exited with code 3, signal null',
    })
  );
  await batch.endBatch();
});

test.each<['getStatus' | 'scanStart']>([['getStatus'], ['scanStart']])(
  'ends the session when %s fails',
  async (step) => {
    const { scanner, daemons } = setUpScanner();
    const batch = scanner.startBatch();
    const sheet = batch.scanSheet();
    const daemon = await daemons.next();
    await daemon.expectOpenSession();

    if (step === 'scanStart') {
      await daemon.expectCommand({ kind: 'getStatus' });
      daemon.respondFeederStatus(true);
    }
    await daemon.expectCommand({ kind: step });
    daemon.respondError('driver', `${step} failed (501)`);
    await daemon.expectExit();

    expect(await sheet).toEqual(
      err({
        code: 'scan_failed',
        message: `DeskPro ${step} failed: ${step} failed (501)`,
      })
    );
    await batch.endBatch();
    daemon.expectNoMoreCommands();
  }
);

test('fails the batch when a sheet is missing a side at the end', async () => {
  const { batch, daemon, firstSheet } = await startFeeding();

  daemon.sendSheet(1);
  daemon.sendSide(2, ScanSide.Front);
  daemon.sendBatchEnd();
  expect(await firstSheet).toEqual(sheetImages(1));
  expect(await batch.scanSheet()).toEqual(
    err({
      code: 'scan_failed',
      message: 'DeskPro sent only one side of sheet 2',
    })
  );

  await expectEndWithoutStopping(batch, daemon);
});

test('keeps the batch open if scanning resumes during the grace period', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { batch, daemon, firstSheet } = await startFeeding({
    trailingImagesWaitMs: 1_000,
  });

  daemon.sendBatchEnd();
  daemon.sendEvent(control(ControlType.Feeder, 1));
  daemon.sendEvent(control(ControlType.Status, ScannerState.Scanning));
  await vi.advanceTimersByTimeAsync(1_000);
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  daemon.sendBatchEnd();
  const end = batch.scanSheet();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await end).toEqual(NO_MORE_SHEETS);

  await expectEndWithoutStopping(batch, daemon);
});

function useFakeTimeouts(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

test('treats the scanner going ready with paper in the feeder as a pause on the scanner', async () => {
  useFakeTimeouts();
  const logger = mockBaseLogger({ fn: vi.fn });
  const onPausedOnScanner = vi.fn();
  const { batch, daemon, firstSheet } = await startFeeding(
    { logger, scannerPauseGraceMs: 1_000 },
    { onPausedOnScanner }
  );
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  daemon.sendEvent(control(ControlType.Status, ScannerState.Ready));
  await vi.advanceTimersByTimeAsync(500);
  daemon.sendEvent(control(ControlType.Feeder, 1));
  await vi.advanceTimersByTimeAsync(499);
  daemon.expectNoMoreCommands();
  await vi.advanceTimersByTimeAsync(1);
  await daemon.expectCommand({ kind: 'setReady', ready: false });
  daemon.respondOk();
  await vi.waitFor(() => expect(onPausedOnScanner).toHaveBeenCalledOnce());
  expect(logger.log).toHaveBeenCalledWith(LogEventId.ScannerEvent, 'system', {
    message:
      'DeskPro was paused on the scanner; its resume button is disabled until the batch resumes.',
  });

  daemon.sendEvent(control(ControlType.Status, ScannerState.NotReady));
  daemon.sendEvent(control(ControlType.Status, ScannerState.Ready));
  await vi.advanceTimersByTimeAsync(1_000);
  expect(onPausedOnScanner).toHaveBeenCalledOnce();

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondOk();
  await vi.advanceTimersByTimeAsync(0);
  await daemon.expectExit();
  expect(await finished).toEqual(ok({ doubleFed: false }));
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);

  await expectEndOfClosedSession(batch, daemon);
});

test('keeps images that arrive while stopping a feed that was already draining', async () => {
  useFakeTimeouts();
  const { batch, daemon, firstSheet } = await startFeeding({
    trailingImagesWaitMs: 1_000,
  });
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  daemon.sendBatchEnd();
  await vi.advanceTimersByTimeAsync(500);
  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  await vi.advanceTimersByTimeAsync(600);
  daemon.sendSheet(2);
  daemon.respondOk();
  await vi.advanceTimersByTimeAsync(1_000);
  await daemon.expectExit();
  expect(await finished).toEqual(ok({ doubleFed: false }));
  expect(await batch.scanSheet()).toEqual(sheetImages(2));
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);

  await expectEndOfClosedSession(batch, daemon);
});

test('treats paper added after the end of the stack as a pause on the scanner', async () => {
  useFakeTimeouts();
  const onPausedOnScanner = vi.fn();
  const { batch, daemon, firstSheet } = await startFeeding(
    { trailingImagesWaitMs: 1_000, scannerPauseGraceMs: 1_000 },
    { onPausedOnScanner }
  );
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  daemon.sendBatchEnd();
  await vi.advanceTimersByTimeAsync(500);
  daemon.sendEvent(control(ControlType.Feeder, 1));
  await vi.advanceTimersByTimeAsync(1_000);
  await daemon.expectCommand({ kind: 'setReady', ready: false });
  daemon.respondOk();
  await vi.waitFor(() => expect(onPausedOnScanner).toHaveBeenCalledOnce());

  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondOk();
  await vi.advanceTimersByTimeAsync(1_000);
  await daemon.expectExit();
  expect(await finished).toEqual(ok({ doubleFed: false }));
  expect(await batch.scanSheet()).toEqual(NO_MORE_SHEETS);

  await expectEndOfClosedSession(batch, daemon);
});

test('pauses the batch when the scanner does not answer disabling its resume button', async () => {
  useFakeTimeouts();
  const logger = mockBaseLogger({ fn: vi.fn });
  const onPausedOnScanner = vi.fn();
  const { batch, daemon } = await startFeeding(
    { logger, scannerPauseGraceMs: 1_000, exitTimeoutMs: 2_000 },
    { onPausedOnScanner }
  );

  daemon.sendEvent(control(ControlType.Status, ScannerState.Ready));
  await vi.advanceTimersByTimeAsync(1_000);
  await daemon.expectCommand({ kind: 'setReady', ready: false });
  await vi.advanceTimersByTimeAsync(2_000);
  expect(onPausedOnScanner).toHaveBeenCalledOnce();
  expect(logger.log).toHaveBeenCalledWith(LogEventId.ScannerEvent, 'system', {
    message:
      'DeskPro was paused on the scanner, but disabling its resume button failed: DeskPro did not answer within 2000 ms',
    disposition: 'failure',
  });

  const ended = batch.endBatch();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondOk();
  daemon.respondOk();
  await vi.advanceTimersByTimeAsync(0);
  await daemon.expectExit();
  await ended;
  daemon.expectNoMoreCommands();
});

test('logs a pause on the scanner that it cannot disable the resume button for', async () => {
  useFakeTimeouts();
  const logger = mockBaseLogger({ fn: vi.fn });
  const { batch, daemon } = await startFeeding({
    logger,
    scannerPauseGraceMs: 1_000,
  });

  daemon.sendEvent(control(ControlType.Status, ScannerState.Ready));
  await vi.advanceTimersByTimeAsync(1_000);
  await daemon.expectCommand({ kind: 'setReady', ready: false });
  daemon.respondError('scannerErrorActive', 'scanner shows an error');
  await vi.waitFor(() =>
    expect(logger.log).toHaveBeenCalledWith(LogEventId.ScannerEvent, 'system', {
      message:
        'DeskPro was paused on the scanner, but disabling its resume button failed: scanner shows an error',
      disposition: 'failure',
    })
  );

  const ended = batch.endBatch();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.respondOk();
  await vi.advanceTimersByTimeAsync(0);
  await daemon.expectExit();
  await ended;
  daemon.expectNoMoreCommands();
});

test('does not treat the scanner going ready as a pause if it then empties its feeder or scans on', async () => {
  useFakeTimeouts();
  const onPausedOnScanner = vi.fn();
  const { batch, daemon, firstSheet } = await startFeeding(
    { scannerPauseGraceMs: 1_000, trailingImagesWaitMs: 0 },
    { onPausedOnScanner }
  );

  daemon.sendEvent(control(ControlType.Status, ScannerState.Ready));
  await vi.advanceTimersByTimeAsync(500);
  daemon.sendEvent(control(ControlType.Status, ScannerState.Scanning));
  await vi.advanceTimersByTimeAsync(1_000);
  daemon.sendSheet(1);
  expect(await firstSheet).toEqual(sheetImages(1));

  daemon.sendEvent(control(ControlType.Status, ScannerState.Ready));
  await vi.advanceTimersByTimeAsync(500);
  daemon.sendEvent(control(ControlType.Feeder, 0));
  const end = batch.scanSheet();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await end).toEqual(NO_MORE_SHEETS);
  expect(onPausedOnScanner).not.toHaveBeenCalled();

  await expectEndWithoutStopping(batch, daemon);
});

test('does not treat the scanner going ready after being asked to stop as a pause on the scanner', async () => {
  useFakeTimeouts();
  const onPausedOnScanner = vi.fn();
  const { batch, daemon } = await startFeeding(
    { scannerPauseGraceMs: 1_000, trailingImagesWaitMs: 0 },
    { onPausedOnScanner }
  );

  daemon.sendEvent(control(ControlType.Status, ScannerState.Ready));
  const finished = batch.finishFeeding?.();
  await daemon.expectCommand({ kind: 'scanStop' });
  daemon.sendEvent(control(ControlType.Status, ScannerState.Ready));
  daemon.respondOk();
  await vi.advanceTimersByTimeAsync(1_000);
  await daemon.expectExit();
  expect(await finished).toEqual(ok({ doubleFed: false }));
  expect(onPausedOnScanner).not.toHaveBeenCalled();

  await expectEndOfClosedSession(batch, daemon);
});

test('kills the daemon when starting the scan does not answer', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { scanner, daemons } = setUpScanner({ setupTimeoutMs: 30_000 });
  const batch = scanner.startBatch();
  const sheet = batch.scanSheet();
  const daemon = await daemons.next();
  await daemon.expectOpenSession();
  await daemon.expectCommand({ kind: 'getStatus' });
  await vi.advanceTimersByTimeAsync(30_000);

  expect(await sheet).toEqual(
    err({
      code: 'scan_failed',
      message: 'DeskPro did not respond while starting the scan',
    })
  );
  await batch.endBatch();
  daemon.expectNoMoreCommands();
});
