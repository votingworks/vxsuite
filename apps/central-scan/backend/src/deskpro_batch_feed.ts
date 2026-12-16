import {
  deferred,
  deferredQueue,
  err,
  iter,
  ok,
  type Result,
  sleep,
  throwIllegalValue,
  timeout,
} from '@votingworks/basics';
import {
  ControlType,
  ScannerErrorCode,
  type DaemonEvent,
  type ImageHeader,
  type ScannedImage,
  type ScannerClient,
  type ScannerError,
  OutputTray,
  ScannerState,
  ScanSide,
} from '@votingworks/deskpro-scanner';
import type { EncodedImage } from '@votingworks/types';
import makeDebug from 'debug';
import type {
  BatchScannerError,
  BatchScannerErrorCode,
  ScannedSheetInfo,
} from './batch_scanner.ts';

const debug = makeDebug('deskpro-scanner:feed');
const debugDriver = makeDebug('deskpro-scanner:driver');

/** How many of the driver's latest log lines to keep for diagnosing a failure. */
export const DRIVER_LOG_TAIL_LINES = 200;

/** How long to wait for images still in transit once the scanner has stopped or run out of paper. */
export const DEFAULT_TRAILING_IMAGES_WAIT_MS = 1_000;

/**
 * How long the scanner must stay ready with paper in the feeder before the feed treats it as
 * paused on the scanner; at the end of a stack it reports the feeder empty seconds before ready.
 */
export const DEFAULT_SCANNER_PAUSE_GRACE_MS = 1_000;

/**
 * - `busy`: scanning, or not ready
 * - `outOfPaper`: ready with the feeder empty, as at the end of a stack
 * - `pausedWithPaper`: ready with paper still in the feeder
 */
type ScannerSituation = 'busy' | 'outOfPaper' | 'pausedWithPaper';

type SheetResult = Result<ScannedSheetInfo | undefined, BatchScannerError>;

/** Why the feed couldn't disable the scanner's resume button after it paused. */
export interface DisarmError {
  readonly message: string;
}

/** A scanner command that failed, and which step of the session sent it. */
export interface ScannerStepError {
  readonly step: string;
  readonly error: ScannerError;
}

export interface DeskProBatchFeedOptions {
  readonly trailingImagesWaitMs: number;
  readonly scannerPauseGraceMs: number;
  readonly stopTimeoutMs: number;
  /** Whether a double-fed sheet sent to the rear output tray is skipped rather than failing the feed. */
  readonly ejectDoubleFeeds: boolean;
  /** Called once per double-fed sheet, whose images the feed drops. */
  readonly onDoubleFeed: (header: ImageHeader, ejected: boolean) => void;
  /** Called for each image that arrives after the feed has ended, which the feed drops. */
  readonly onLateImage: (header: ImageHeader) => void;
  /**
   * Called once if the scanner pauses mid-feed (e.g. its pause button), after the feed has asked it
   * to ignore its resume button, with the result of that request.
   */
  readonly onPausedOnScanner: (disarmed: Result<void, DisarmError>) => void;
}

/**
 * - `idle`: before the scanner has accepted `scanStart`
 * - `feeding`: scanning sheets
 * - `draining`: feeder empty and scanner ready, waiting for trailing images
 * - `pausedOnScanner`: the scanner paused itself with paper left, until the feed is stopped
 * - `stopping`: asked to stop, waiting for the scanner and for trailing images
 * - `failed`: the feed has failed, but the scanner may still be moving
 * - `done`: the feed has ended and the scanner has stopped
 */
type Phase =
  | 'idle'
  | 'feeding'
  | 'draining'
  | 'pausedOnScanner'
  | 'stopping'
  | 'failed'
  | 'done';

interface SheetSides {
  front?: EncodedImage;
  back?: EncodedImage;
  ballotAuditId?: string;
}

function scanErrorCode(
  controlType: number,
  scannerCode: string
): BatchScannerErrorCode {
  switch (scannerCode) {
    case ScannerErrorCode.StapleDetected:
      return 'staple_detected';
    case ScannerErrorCode.QuickStopPressed:
      return 'stopped_on_scanner';
    default:
      break;
  }
  switch (controlType) {
    case ControlType.ScanErrorInterlock:
      return 'cover_open';
    case ControlType.ScanErrorPaperJam:
      return 'jammed';
    case ControlType.ScanErrorDoubleFeed:
      return 'double_feed';
    default:
      return 'scan_failed';
  }
}

function isScanError(controlType: number): boolean {
  return (
    controlType >= ControlType.ScanErrorUnknown &&
    controlType <= ControlType.ScanErrorDoubleFeed
  );
}

/**
 * Runs a session's scan: starts the scanner, pairs its images into sheets, and
 * ends the feed once the scanner has scanned, emptied its feeder and gone ready
 * again, or when asked to stop.
 */
export class DeskProBatchFeed {
  private readonly client: ScannerClient;
  private readonly trailingImagesWaitMs: number;
  private readonly scannerPauseGraceMs: number;
  private readonly stopTimeoutMs: number;
  private readonly ejectDoubleFeeds: boolean;
  private readonly onDoubleFeed: (
    header: ImageHeader,
    ejected: boolean
  ) => void;
  private readonly onLateImage: (header: ImageHeader) => void;
  private readonly onPausedOnScanner: (
    disarmed: Result<void, DisarmError>
  ) => void;
  private readonly sheets = deferredQueue<SheetResult>();
  private readonly ended = deferred<void>();
  private readonly sides = new Map<number, SheetSides>();
  private readonly doubleFedSheets = new Set<number>();
  private phase: Phase = 'idle';
  private sawScanning = false;
  private feederEmpty = false;
  private ready = false;
  private readonly pairedAuditIds: Array<string | undefined> = [];
  private takenSheets = 0;
  private endTimer?: NodeJS.Timeout;
  private scannerPauseTimer?: NodeJS.Timeout;
  private halting?: Promise<Result<void, BatchScannerError>>;
  private scanStopResult?: Promise<Result<void, ScannerError>>;
  private failure?: BatchScannerError;
  private readonly driverLog: string[] = [];

  constructor(
    client: ScannerClient,
    {
      trailingImagesWaitMs,
      scannerPauseGraceMs,
      stopTimeoutMs,
      ejectDoubleFeeds,
      onDoubleFeed,
      onLateImage,
      onPausedOnScanner,
    }: DeskProBatchFeedOptions
  ) {
    this.client = client;
    this.trailingImagesWaitMs = trailingImagesWaitMs;
    this.scannerPauseGraceMs = scannerPauseGraceMs;
    this.stopTimeoutMs = stopTimeoutMs;
    this.ejectDoubleFeeds = ejectDoubleFeeds;
    this.onDoubleFeed = onDoubleFeed;
    this.onLateImage = onLateImage;
    this.onPausedOnScanner = onPausedOnScanner;
    client.on('image', (image) => this.onImage(image));
    client.on('event', (event) => this.onEvent(event));
    client.on('close', (reason) =>
      this.fail('scan_failed', `DeskPro daemon exited: ${reason}`)
    );
  }

  /** Starts the scanner feeding, or ends the feed at once if the feeder is empty. */
  async start(): Promise<Result<void, ScannerStepError>> {
    const status = await this.client.getStatus();
    if (status.isErr()) {
      return err({ step: 'getStatus', error: status.err() });
    }
    if (status.ok().feederLoaded === 0) {
      this.finish();
      return ok();
    }
    const started = await this.client.scanStart();
    if (started.isErr()) {
      return err({ step: 'scanStart', error: started.err() });
    }
    switch (this.phase) {
      case 'idle':
        this.phase = 'feeding';
        this.watchForScannerPause();
        break;
      case 'feeding':
      case 'draining':
      case 'pausedOnScanner':
      case 'stopping':
        break;
      case 'failed':
      case 'done':
        this.phase = 'failed';
        void this.stopScanner();
        break;
      default:
        throwIllegalValue(this.phase);
    }
    return ok();
  }

  /** Resolves to the next sheet, `undefined` once the feed has ended, or the error that failed it. */
  next(): Promise<SheetResult> {
    this.takenSheets += 1;
    return this.sheets.get();
  }

  /** Stops the scanner and ends the feed, or resolves to an error if the scanner was feeding and wouldn't stop. */
  async stop(): Promise<Result<void, BatchScannerError>> {
    if (this.phase === 'idle' || this.phase === 'done') {
      return this.halting ?? ok();
    }
    const halted = await this.halt();
    this.finish();
    return halted;
  }

  /**
   * Stops the scanner but leaves every sheet it fed for `next` to return, or resolves to an error
   * if the scanner was feeding and wouldn't stop.
   */
  async drain(): Promise<Result<void, BatchScannerError>> {
    const halted = await this.halt();
    this.finish();
    return halted;
  }

  private halt(): Promise<Result<void, BatchScannerError>> {
    clearTimeout(this.scannerPauseTimer);
    this.halting ??= this.haltScanner();
    return this.halting;
  }

  private async haltScanner(): Promise<Result<void, BatchScannerError>> {
    if (this.phase === 'idle' || this.phase === 'done') {
      return ok();
    }
    const wasFeeding =
      this.phase === 'feeding' || this.phase === 'pausedOnScanner';
    if (this.phase !== 'failed') {
      this.phase = 'stopping';
      clearTimeout(this.endTimer);
    }
    const stopped = await timeout(this.stopTimeoutMs, this.stopScanner());
    if (wasFeeding && (stopped.type === 'timeout' || stopped.value.isErr())) {
      this.finish();
      return err({
        code: 'scan_failed',
        message: 'DeskPro did not stop feeding when asked',
      });
    }
    await sleep(this.trailingImagesWaitMs);
    return ok();
  }

  private stopScanner(): Promise<Result<void, ScannerError>> {
    this.scanStopResult ??= this.client.scanStop();
    return this.scanStopResult;
  }

  /** Resolves once the feed has ended, successfully or not. */
  whenEnded(): Promise<void> {
    return this.ended.promise;
  }

  /** The error that failed the feed, if it failed. */
  failedWith(): BatchScannerError | undefined {
    return this.failure;
  }

  /** The driver's latest log lines, oldest first. */
  driverLogTail(): readonly string[] {
    return this.driverLog;
  }

  /** The imprinted IDs of the sheets the scanner fed that `next` hasn't returned. */
  queuedAuditIds(): string[] {
    return [
      ...this.pairedAuditIds.slice(this.takenSheets),
      ...iter(this.sides.values()).map((sides) => sides.ballotAuditId),
    ].filter((id) => id !== undefined);
  }

  private onImage({ header, data }: ScannedImage): void {
    debug(
      'image seq=%d side=%d doubleFeed=%d integrity=%d phase=%s',
      header.seqId,
      header.scanSide,
      header.doubleFeed,
      header.integrity,
      this.phase
    );
    if (header.doubleFeed !== 0 && !this.doubleFedSheets.has(header.seqId)) {
      this.doubleFedSheets.add(header.seqId);
      this.sides.delete(header.seqId);
      const ejected =
        this.ejectDoubleFeeds && header.output === OutputTray.Rear;
      this.onDoubleFeed(header, ejected);
      if (!ejected) {
        this.fail(
          'double_feed',
          `DeskPro reported double-fed sheet ${header.seqId}`
        );
      }
    }
    if (this.doubleFedSheets.has(header.seqId)) return;
    if (this.isSettled()) {
      if (this.phase === 'done') this.onLateImage(header);
      return;
    }
    // TODO: reject sheets whose header reports a failed `integrity`, once
    // we've seen what values good sheets report.
    const image: EncodedImage = { encoded: data };
    const sides = this.sides.get(header.seqId) ?? {};
    sides.ballotAuditId ??= header.endorserBackText;
    switch (header.scanSide) {
      case ScanSide.Front:
        sides.front = image;
        break;
      case ScanSide.Back:
        sides.back = image;
        break;
      default:
        this.fail(
          'scan_failed',
          `DeskPro sent an image for unknown side ${header.scanSide}`
        );
        return;
    }
    const { front, back, ballotAuditId } = sides;
    if (front && back) {
      this.sides.delete(header.seqId);
      this.pairedAuditIds.push(ballotAuditId);
      this.sheets.resolve(
        ok({
          images: [front, back],
          ...(ballotAuditId === undefined ? {} : { ballotAuditId }),
        })
      );
    } else {
      this.sides.set(header.seqId, sides);
    }
  }

  private onEvent(event: DaemonEvent): void {
    switch (event.kind) {
      case 'control':
        this.onControl(event);
        break;
      case 'disconnected':
        this.fail('scan_failed', `DeskPro disconnected: ${event.message}`);
        break;
      case 'oversizedImage':
      case 'incompatibleImage':
        this.fail(
          'scan_failed',
          `DeskPro sent an unusable image (${event.kind})`
        );
        break;
      case 'log':
        debugDriver('%s', event.message);
        this.driverLog.push(event.message);
        if (this.driverLog.length > DRIVER_LOG_TAIL_LINES) {
          this.driverLog.shift();
        }
        break;
      default:
        throwIllegalValue(event, 'kind');
    }
  }

  private onControl({
    controlType,
    numData,
    strData,
  }: Extract<DaemonEvent, { kind: 'control' }>): void {
    debug(
      'control type=%d num=%d str=%s phase=%s',
      controlType,
      numData,
      strData,
      this.phase
    );
    if (isScanError(controlType)) {
      this.fail(
        scanErrorCode(controlType, strData),
        `DeskPro reported scan error ${controlType} (scanner code ${strData})`
      );
      return;
    }
    switch (controlType) {
      case ControlType.Error:
        if (numData !== 0) {
          this.fail('scan_failed', `DeskPro driver error: ${strData}`);
        }
        return;
      case ControlType.Status:
        this.ready = numData === ScannerState.Ready;
        this.sawScanning ||= numData === ScannerState.Scanning;
        break;
      case ControlType.Feeder:
        this.feederEmpty = numData === 0;
        break;
      default:
        return;
    }
    if (this.isSettled()) return;
    const situation = this.scannerSituation();
    switch (situation) {
      case 'outOfPaper':
        this.startDraining();
        break;
      case 'pausedWithPaper':
      case 'busy':
        this.stopDraining();
        break;
      default:
        throwIllegalValue(situation);
    }
    this.watchForScannerPause();
  }

  private scannerSituation(): ScannerSituation {
    if (!this.sawScanning || !this.ready) return 'busy';
    return this.feederEmpty ? 'outOfPaper' : 'pausedWithPaper';
  }

  private startDraining(): void {
    if (this.phase !== 'idle' && this.phase !== 'feeding') return;
    this.phase = 'draining';
    // TODO: wait for a signal that every image has arrived (e.g.
    // `getStatus().imagesAvailable` reaching 0) instead of a fixed wait.
    this.endTimer = setTimeout(() => this.finish(), this.trailingImagesWaitMs);
  }

  private stopDraining(): void {
    if (this.phase !== 'draining') return;
    this.phase = 'feeding';
    clearTimeout(this.endTimer);
  }

  /** Whether the scanner stopped with paper left in the feeder though nothing asked it to. */
  private looksPausedOnScanner(): boolean {
    return (
      this.phase === 'feeding' && this.scannerSituation() === 'pausedWithPaper'
    );
  }

  private watchForScannerPause(): void {
    if (!this.looksPausedOnScanner()) {
      clearTimeout(this.scannerPauseTimer);
      this.scannerPauseTimer = undefined;
    } else if (this.scannerPauseTimer === undefined) {
      this.scannerPauseTimer = setTimeout(
        () => void this.disarmPausedScanner(),
        this.scannerPauseGraceMs
      );
    }
  }

  private async disarmPausedScanner(): Promise<void> {
    this.phase = 'pausedOnScanner';
    const disarmed = await timeout(
      this.stopTimeoutMs,
      this.client.setReady(false)
    );
    this.onPausedOnScanner(
      disarmed.type === 'timeout'
        ? err({
            message: `DeskPro did not answer within ${this.stopTimeoutMs} ms`,
          })
        : disarmed.value
    );
  }

  private isSettled(): boolean {
    return this.phase === 'failed' || this.phase === 'done';
  }

  /** Ends the feed, failing it if a sheet is missing a side. */
  private finish(): void {
    const [unpaired] = this.sides.keys();
    this.settle(
      'done',
      unpaired === undefined
        ? ok(undefined)
        : err({
            code: 'scan_failed',
            message: `DeskPro sent only one side of sheet ${unpaired}`,
          })
    );
  }

  /** Fails the feed, stopping the scanner so it feeds no sheets the batch won't count. */
  private fail(code: BatchScannerErrorCode, message: string): void {
    if (this.isSettled()) return;
    const wasFeeding = this.phase !== 'idle';
    this.failure = { code, message };
    this.settle(
      this.phase === 'idle' ? 'done' : 'failed',
      err({ code, message })
    );
    if (wasFeeding) void this.stopScanner();
  }

  private settle(phase: 'failed' | 'done', result: SheetResult): void {
    const wasSettled = this.isSettled();
    this.phase = phase;
    clearTimeout(this.endTimer);
    clearTimeout(this.scannerPauseTimer);
    if (!wasSettled) {
      this.sheets.resolveAll(result);
      this.ended.resolve();
    }
  }
}
