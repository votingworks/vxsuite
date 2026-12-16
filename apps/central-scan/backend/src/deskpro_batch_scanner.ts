import { readFile } from 'node:fs/promises';
import { err, ok, type Result, sleep, timeout } from '@votingworks/basics';
import { isDeviceAttached } from '@votingworks/backend';
import { type BaseLogger, LogEventId } from '@votingworks/logging';
import {
  type ImageHeader,
  isBackImprinterCartridgeDetected,
  parseScannerInfo,
  type ScannerClient,
  type ScannerError,
  type ScannerResult,
  VX_BACK_IMPRINT_PROFILE_PATH,
  VX_PROFILE_PATH,
  withDoubleFeedEjection,
} from '@votingworks/deskpro-scanner';
import type {
  BatchControl,
  BatchScanner,
  BatchScannerError,
  ScanOptions,
  StoppedFeed,
} from './batch_scanner.ts';
import {
  DEFAULT_TRAILING_IMAGES_WAIT_MS,
  DEFAULT_SCANNER_PAUSE_GRACE_MS,
  DeskProBatchFeed,
  type DeskProBatchFeedOptions,
  type DisarmError,
  type ScannerStepError,
} from './deskpro_batch_feed.ts';

export const INOTEC_VENDOR_ID = 0x2bcc;
export const INOTEC_DESKPRO_PRODUCT_ID = 0x0001;

export const DESKPRO_APP_ID = 'VxCentralScan';

/** The scanner refuses connections for 10–15 s after a client exits without disconnecting. */
export const DEFAULT_CONNECT_ATTEMPTS = 10;
export const DEFAULT_CONNECT_RETRY_DELAY_MS = 2_000;
export const DEFAULT_SETUP_TIMEOUT_MS = 30_000;
export const DEFAULT_EXIT_TIMEOUT_MS = 5_000;
export const DEFAULT_IMPRINTER_CHECK_INTERVAL_MS = 30_000;

/** Counter 1 zero-padded to four digits; the profile's Count Mode "Next" makes the set value the next sheet's. */
const IMPRINT_COUNTER_TEMPLATE = '%NMC4%%CNT1%';
const IMPRINT_COUNTER_INDEX = 0;

export interface DeskProBatchScannerOptions {
  readonly createClient: () => ScannerClient;
  readonly logger: BaseLogger;
  readonly profilePath?: string;
  readonly backImprintProfilePath?: string;
  readonly connectAttempts?: number;
  readonly connectRetryDelayMs?: number;
  readonly setupTimeoutMs?: number;
  readonly exitTimeoutMs?: number;
  readonly trailingImagesWaitMs?: number;
  readonly scannerPauseGraceMs?: number;
  /** How long a check for the imprinter cartridge stays current. */
  readonly imprinterCheckIntervalMs?: number;
}

interface Connection {
  readonly client: ScannerClient;
  readonly closed: Promise<void>;
}

interface Session extends Connection {
  readonly feed: DeskProBatchFeed;
}

interface ImprinterCheck {
  readonly detected: boolean;
  readonly checkedAt: number;
}

function scanFailed(step: string, error: ScannerError): BatchScannerError {
  return {
    code: error.code === 'scannerErrorActive' ? 'error_active' : 'scan_failed',
    message: `DeskPro ${step} failed: ${error.message}`,
  };
}

function startConnection(client: ScannerClient): Connection {
  const closed = new Promise<void>((resolve) => {
    client.once('close', () => resolve());
  });
  return { client, closed };
}

function startSession(
  client: ScannerClient,
  feedOptions: DeskProBatchFeedOptions
): Session {
  return {
    ...startConnection(client),
    feed: new DeskProBatchFeed(client, feedOptions),
  };
}

async function connect(
  client: ScannerClient
): Promise<Result<void, ScannerStepError>> {
  const started = await client.start();
  if (started.isErr()) {
    return err({ step: 'connect', error: started.err() });
  }
  const connected = await client.connect(DESKPRO_APP_ID);
  if (connected.isErr()) {
    return err({ step: 'connect', error: connected.err() });
  }
  return ok();
}

/** Stops the daemon, which disconnects from the scanner first, and waits for it to go. */
async function killSession({ client, closed }: Connection): Promise<void> {
  client.stop();
  await closed;
}

/** Asks the daemon to disconnect and exit, killing it if it can't in time, and waits for it to go. */
async function endSession(
  session: Connection,
  timeoutMs: number
): Promise<void> {
  const exited = await timeout(
    timeoutMs,
    session.client.exit().then(async (result) => {
      if (result.isOk()) await session.closed;
      return result;
    })
  );
  if (exited.type === 'timeout' || exited.value.isErr()) {
    await killSession(session);
  }
}

/** Reports how a feed stopped. */
function toStoppedFeed(
  session: Session,
  stopped: Result<void, BatchScannerError>
): Result<StoppedFeed, BatchScannerError> {
  if (stopped.isErr()) {
    return err(stopped.err());
  }
  const failure = session.feed.failedWith();
  if (failure && failure.code !== 'double_feed') return err(failure);
  return ok({ doubleFed: failure !== undefined });
}

/**
 * A {@link BatchScanner} for the InoTec SCAMAX DeskPro. Each batch runs its own `deskproctl`
 * session, since only a fresh process reliably reconnects after the scanner is lost.
 */
export class DeskProBatchScanner implements BatchScanner {
  private readonly createClient: () => ScannerClient;
  private readonly logger: BaseLogger;
  private readonly profilePath: string;
  private readonly backImprintProfilePath: string;
  private readonly connectAttempts: number;
  private readonly connectRetryDelayMs: number;
  private readonly setupTimeoutMs: number;
  private readonly exitTimeoutMs: number;
  private readonly trailingImagesWaitMs: number;
  private readonly scannerPauseGraceMs: number;
  private readonly imprinterCheckIntervalMs: number;
  private liveConnections = 0;
  private imprinterCheck?: ImprinterCheck;
  private imprinterProbe?: Promise<boolean>;

  constructor({
    createClient,
    logger,
    profilePath = VX_PROFILE_PATH,
    backImprintProfilePath = VX_BACK_IMPRINT_PROFILE_PATH,
    connectAttempts = DEFAULT_CONNECT_ATTEMPTS,
    connectRetryDelayMs = DEFAULT_CONNECT_RETRY_DELAY_MS,
    setupTimeoutMs = DEFAULT_SETUP_TIMEOUT_MS,
    exitTimeoutMs = DEFAULT_EXIT_TIMEOUT_MS,
    trailingImagesWaitMs = DEFAULT_TRAILING_IMAGES_WAIT_MS,
    scannerPauseGraceMs = DEFAULT_SCANNER_PAUSE_GRACE_MS,
    imprinterCheckIntervalMs = DEFAULT_IMPRINTER_CHECK_INTERVAL_MS,
  }: DeskProBatchScannerOptions) {
    this.createClient = () => {
      const client = createClient();
      this.liveConnections += 1;
      client.once('close', () => {
        this.liveConnections -= 1;
        if (this.imprinterCheck) {
          this.imprinterCheck = {
            ...this.imprinterCheck,
            checkedAt: Date.now(),
          };
        }
      });
      return client;
    };
    this.logger = logger;
    this.profilePath = profilePath;
    this.backImprintProfilePath = backImprintProfilePath;
    this.connectAttempts = connectAttempts;
    this.connectRetryDelayMs = connectRetryDelayMs;
    this.setupTimeoutMs = setupTimeoutMs;
    this.exitTimeoutMs = exitTimeoutMs;
    this.trailingImagesWaitMs = trailingImagesWaitMs;
    this.scannerPauseGraceMs = scannerPauseGraceMs;
    this.imprinterCheckIntervalMs = imprinterCheckIntervalMs;
  }

  canEjectDoubleFeeds(): boolean {
    return true;
  }

  isAttached(): boolean {
    return isDeviceAttached(
      ({ deviceDescriptor }) =>
        deviceDescriptor.idVendor === INOTEC_VENDOR_ID &&
        deviceDescriptor.idProduct === INOTEC_DESKPRO_PRODUCT_ID
    );
  }

  /**
   * Whether the scanner reports a back imprinter cartridge. Asking takes a session of its own, so
   * the answer is reused while another session is open and for a while after the last one closes.
   */
  async isImprinterDetected(): Promise<boolean> {
    if (this.imprinterProbe) {
      return this.imprinterProbe;
    }
    if (!this.isAttached()) {
      this.imprinterCheck = undefined;
      return false;
    }
    const lastCheck = this.imprinterCheck;
    const isCurrent =
      lastCheck !== undefined &&
      Date.now() - lastCheck.checkedAt < this.imprinterCheckIntervalMs;
    if (isCurrent || this.liveConnections > 0) {
      return lastCheck?.detected ?? false;
    }
    this.imprinterProbe = this.checkImprinter().finally(() => {
      this.imprinterProbe = undefined;
    });
    return this.imprinterProbe;
  }

  /** Re-reads the cartridge state, keeping the last answer if the scanner can't be asked or read. */
  private async checkImprinter(): Promise<boolean> {
    const info = await this.readScannerInfo();
    const detected =
      info === undefined
        ? (this.imprinterCheck?.detected ?? false)
        : isBackImprinterCartridgeDetected(info);
    this.imprinterCheck = { detected, checkedAt: Date.now() };
    return detected;
  }

  private async readScannerInfo(): Promise<Map<string, string> | undefined> {
    for (let attempt = 1; ; attempt += 1) {
      const connection = startConnection(this.createClient());
      const infoResult = await timeout(
        this.setupTimeoutMs,
        this.getScannerInfo(connection.client)
      );
      if (infoResult.type === 'timeout') {
        await killSession(connection);
        this.logImprinterCheckFailure('DeskPro did not answer in time');
        return undefined;
      }
      await endSession(connection, this.exitTimeoutMs);
      const info = infoResult.value;
      if (info.isOk()) {
        const parsed = parseScannerInfo(info.ok());
        if (parsed === undefined) {
          this.logImprinterCheckFailure(
            `unrecognized scanner info: ${info.ok()}`
          );
        }
        return parsed;
      }
      const { code, message } = info.err();
      if (code !== 'scannerInUse' || attempt >= this.connectAttempts) {
        this.logImprinterCheckFailure(`${code} (${message})`);
        return undefined;
      }
      await sleep(this.connectRetryDelayMs);
    }
  }

  private logImprinterCheckFailure(reason: string): void {
    this.logger.log(LogEventId.ImprinterStatus, 'system', {
      message: `Could not check for an imprinter cartridge: ${reason}`,
      disposition: 'failure',
    });
  }

  private async getScannerInfo(
    client: ScannerClient
  ): Promise<ScannerResult<string>> {
    const connected = await connect(client);
    if (connected.isErr()) {
      return err(connected.err().error);
    }
    return client.getScannerInfo();
  }

  startBatch({
    imprintIdPrefix,
    ejectDoubleFeeds = false,
    onDoubleFeedEjected,
    onPausedOnScanner,
  }: ScanOptions = {}): BatchControl {
    let opening: Promise<Result<Session, BatchScannerError>> | undefined;
    const onDoubleFeed = (
      { seqId, output, endorserBackText }: ImageHeader,
      ejected: boolean
    ) => {
      this.logger.log(LogEventId.ScannerEvent, 'system', {
        message: ejected
          ? `DeskPro sent double-fed sheet ${seqId} to the rear output tray; the batch will not count it.`
          : `DeskPro reported double-fed sheet ${seqId}; the batch will not count it.`,
        outputTray: output,
        ...(endorserBackText ? { ballotAuditId: endorserBackText } : {}),
      });
      if (ejected) onDoubleFeedEjected?.();
    };
    const onLateImage = ({ seqId, endorserBackText }: ImageHeader) => {
      this.logger.log(LogEventId.ScannerEvent, 'system', {
        message: `DeskPro sent an image of sheet ${seqId} after the feed ended; the batch will not count it.`,
        disposition: 'failure',
        ...(endorserBackText ? { ballotAuditId: endorserBackText } : {}),
      });
    };
    const onScannerPaused = (disarmed: Result<void, DisarmError>) => {
      this.logger.log(LogEventId.ScannerEvent, 'system', {
        message: disarmed.isOk()
          ? 'DeskPro was paused on the scanner; its resume button is disabled until the batch resumes.'
          : `DeskPro was paused on the scanner, but disabling its resume button failed: ${disarmed.err().message}`,
        ...(disarmed.isOk() ? {} : { disposition: 'failure' }),
      });
      onPausedOnScanner?.();
    };
    let draining: Promise<Result<StoppedFeed, BatchScannerError>> | undefined;
    let closing: Promise<void> | undefined;
    const closeSession = (session: Session): Promise<void> => {
      closing ??= this.closeSession(session);
      return closing;
    };

    return {
      scanSheet: async () => {
        if (!opening && draining) {
          return ok(undefined);
        }
        opening ??= this.openSession({
          imprintIdPrefix,
          ejectDoubleFeeds,
          onDoubleFeed,
          onLateImage,
          onPausedOnScanner: onScannerPaused,
        })
          .then((opened) =>
            opened.isOk() ? this.startFeeding(opened.ok()) : opened
          )
          .then((opened) => {
            if (opened.isOk()) {
              const session = opened.ok();
              void session.feed.whenEnded().then(() => closeSession(session));
            }
            return opened;
          })
          .then((opened) =>
            opened.isErr() && !this.isAttached()
              ? err({ ...opened.err(), code: 'disconnected' })
              : opened
          );
        const opened = await opening;
        if (opened.isErr()) {
          return opened;
        }
        const { feed } = opened.ok();
        const sheet = await feed.next();
        if (sheet.isErr()) {
          this.logger.log(LogEventId.ScannerEvent, 'system', {
            message: `DeskPro driver log before the batch failed (${sheet.err().message})`,
            driverLog: feed.driverLogTail().join('\n'),
          });
        }
        return sheet;
      },

      finishFeeding: () => {
        draining ??= (async () => {
          const opened = await opening;
          if (!opened?.isOk()) {
            return ok({ doubleFed: false });
          }
          const session = opened.ok();
          const drained = await session.feed.drain();
          await closeSession(session);
          return toStoppedFeed(session, drained);
        })();
        return draining;
      },

      endBatch: async () => {
        const opened = await opening;
        if (opened?.isOk()) {
          const session = opened.ok();
          await closeSession(session);
          this.logDroppedAuditIds(session.feed.queuedAuditIds());
        }
      },
    };
  }

  /**
   * Stops the scanner and ends the session, so neither the scanner's Start button nor its resume
   * button can feed sheets the batch won't see; kills the session if the scanner won't stop.
   */
  private async closeSession(session: Session): Promise<void> {
    const stopped = await session.feed.stop();
    if (stopped.isErr()) {
      await killSession(session);
    } else {
      await endSession(session, this.exitTimeoutMs);
    }
  }

  /** Logs the IDs imprinted on sheets the batch drops, which get a new one when rescanned. */
  private logDroppedAuditIds(droppedAuditIds: readonly string[]): void {
    if (droppedAuditIds.length > 0) {
      this.logger.log(LogEventId.ScannerEvent, 'system', {
        message: `Dropped ${droppedAuditIds.length} imprinted sheet(s) the batch will not count; rescanning imprints a new ID.`,
        droppedAuditIds: droppedAuditIds.join(','),
      });
    }
  }

  private async openSession({
    imprintIdPrefix,
    ejectDoubleFeeds,
    onDoubleFeed,
    onLateImage,
    onPausedOnScanner,
  }: {
    imprintIdPrefix?: string;
  } & Pick<
    DeskProBatchFeedOptions,
    'ejectDoubleFeeds' | 'onDoubleFeed' | 'onLateImage' | 'onPausedOnScanner'
  >): Promise<Result<Session, BatchScannerError>> {
    const shippedProfile = await readFile(
      imprintIdPrefix === undefined
        ? this.profilePath
        : this.backImprintProfilePath,
      'utf8'
    );
    const profile = ejectDoubleFeeds
      ? withDoubleFeedEjection(shippedProfile)
      : shippedProfile;
    await this.imprinterProbe;

    for (let attempt = 1; ; attempt += 1) {
      const session = startSession(this.createClient(), {
        trailingImagesWaitMs: this.trailingImagesWaitMs,
        scannerPauseGraceMs: this.scannerPauseGraceMs,
        stopTimeoutMs: this.exitTimeoutMs,
        ejectDoubleFeeds,
        onDoubleFeed,
        onLateImage,
        onPausedOnScanner,
      });
      const setUpResult = await timeout(
        this.setupTimeoutMs,
        this.setUp(session.client, profile, imprintIdPrefix)
      );
      if (setUpResult.type === 'timeout') {
        await killSession(session);
        return err({
          code: 'scan_failed',
          message: 'DeskPro did not respond during setup',
        });
      }
      const setUp = setUpResult.value;
      if (setUp.isOk()) {
        return ok(session);
      }

      await endSession(session, this.exitTimeoutMs);
      const { step, error } = setUp.err();
      if (
        step !== 'connect' ||
        error.code !== 'scannerInUse' ||
        attempt >= this.connectAttempts
      ) {
        return err(scanFailed(step, error));
      }
      await sleep(this.connectRetryDelayMs);
    }
  }

  /** Starts feeding, or ends the feed at once if the feeder is empty; ends the session on failure. */
  private async startFeeding(
    session: Session
  ): Promise<Result<Session, BatchScannerError>> {
    const startResult = await timeout(
      this.setupTimeoutMs,
      session.feed.start()
    );
    if (startResult.type === 'timeout') {
      await killSession(session);
      return err({
        code: 'scan_failed',
        message: 'DeskPro did not respond while starting the scan',
      });
    }
    const started = startResult.value;
    if (started.isErr()) {
      await endSession(session, this.exitTimeoutMs);
      const { step, error } = started.err();
      return err(scanFailed(step, error));
    }
    return ok(session);
  }

  private async setUp(
    client: ScannerClient,
    profile: string,
    imprintIdPrefix?: string
  ): Promise<Result<void, ScannerStepError>> {
    const connected = await connect(client);
    if (connected.isErr()) {
      return connected;
    }
    const profileSet = await client.setProfile(profile);
    if (profileSet.isErr()) {
      return err({ step: 'setProfile', error: profileSet.err() });
    }
    if (imprintIdPrefix !== undefined) {
      const textSet = await client.setImprinterText(
        'back',
        `${imprintIdPrefix}_${IMPRINT_COUNTER_TEMPLATE}`
      );
      if (textSet.isErr()) {
        return err({ step: 'setImprinterText', error: textSet.err() });
      }
      const counterSet = await client.setCounter(IMPRINT_COUNTER_INDEX, 0);
      if (counterSet.isErr()) {
        return err({ step: 'setCounter', error: counterSet.err() });
      }
    }
    const ready = await client.setReady(true);
    if (ready.isErr()) {
      return err({ step: 'setReady', error: ready.err() });
    }
    return ok();
  }
}
