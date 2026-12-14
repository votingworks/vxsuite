import {
  assert,
  deferredQueue,
  type EnumValues,
  err,
  ok,
  type Result,
} from '@votingworks/basics';
import makeDebug from 'debug';
import { join } from 'node:path';
import { dirSync } from 'tmp';
import {
  BmdBallotPaperSize,
  HmpbBallotPaperSize,
  Tabulation,
  ballotPaperDimensions,
} from '@votingworks/types';
import { LogEventId, type BaseLogger } from '@votingworks/logging';
import { isDeviceAttached } from '@votingworks/backend';
import { streamExecFile } from './exec.ts';
import { StreamLines } from './util/stream_lines.ts';
import type {
  BatchControl,
  BatchScanner,
  BatchScannerError,
  BatchScannerErrorCode,
  ScannedSheetInfo,
  ScanOptions,
} from './batch_scanner.ts';

const debug = makeDebug('scan:scanner');

export const FUJITSU_VENDOR_ID = 0x4c5;
export const FUJITSU_FI_7160_PRODUCT_ID = 0x132e;
export const FUJITSU_FI_8170_PRODUCT_ID = 0x15ff;
const SANE_STATUS_JAMMED = 6;
const SANE_STATUS_NO_DOCS = 7;
const SANE_STATUS_COVER_OPEN = 8;
const SEQUENTIAL_BALLOT_ID_STRING = '_%04ud';
// The fi-8950 silently fails to imprint if the --endorserString option
// exceeds this character limit.
const FI_8950_ENDORSER_STRING_CHAR_LIMIT = 40;
const MAX_PREFIX_LENGTH =
  FI_8950_ENDORSER_STRING_CHAR_LIMIT - SEQUENTIAL_BALLOT_ID_STRING.length;

export const EXPECTED_IMPRINTER_UNATTACHED_ERROR =
  'attempted to set readonly option endorser';

export const ScannerImageFormat = {
  JPEG: 'jpeg',
  PNG: 'png',
} as const;

export type ScannerImageFormat = EnumValues<typeof ScannerImageFormat>;

export const ScannerMode = {
  Lineart: 'lineart',
  Gray: 'gray',
  Color: 'color',
} as const;

export type ScannerMode = EnumValues<typeof ScannerMode>;

export interface Options {
  format?: ScannerImageFormat;
  mode?: ScannerMode;
  logger: BaseLogger;
}

function scanimageErrorCode(exitCode: number | null): BatchScannerErrorCode {
  switch (exitCode) {
    case SANE_STATUS_JAMMED:
      return 'jammed';
    case SANE_STATUS_COVER_OPEN:
      return 'cover_open';
    default:
      return 'scan_failed';
  }
}

function zeroPad(number: number, maxLength = 2): string {
  return number.toString().padStart(maxLength, '0');
}

function dateStamp(date: Date = new Date()): string {
  return `${zeroPad(date.getFullYear(), 4)}${zeroPad(
    date.getMonth() + 1
  )}${zeroPad(date.getDay())}_${zeroPad(date.getHours())}${zeroPad(
    date.getMinutes()
  )}${zeroPad(date.getSeconds())}`;
}

/**
 * Scans duplex images in batch mode from a Fujitsu scanner.
 */
export class FujitsuScanner implements BatchScanner {
  private readonly format: ScannerImageFormat;
  private readonly mode?: ScannerMode;
  private readonly logger: BaseLogger;

  constructor({ format = ScannerImageFormat.JPEG, logger, mode }: Options) {
    this.format = format;
    this.mode = mode;
    this.logger = logger;
  }

  isAttached(): boolean {
    return isDeviceAttached(
      (device) => device.deviceDescriptor.idVendor === FUJITSU_VENDOR_ID
    );
  }

  canEjectDoubleFeeds(): boolean {
    return false;
  }

  isImprinterDetected(): Promise<boolean> {
    return new Promise((resolve) => {
      const process = streamExecFile('scanimage', [
        '--device-name',
        'fujitsu',
        '--endorser=yes',
        '--format=jpeg',
        '--dont-scan',
      ]);

      assert(process.stderr);
      let stderr = '';
      process.stderr.on('data', (data: string) => {
        // Collect all stderr output rather than checking each chunk as it comes
        // in because the message we're looking for may be split across multiple
        // chunks.
        stderr += data;
      });

      process.on('close', () => {
        // If there is no imprinter attached a message will be sent to stderr
        // that the endorser parameter is readonly.
        const hasErrorMessage = stderr.includes(
          EXPECTED_IMPRINTER_UNATTACHED_ERROR
        );
        resolve(!hasErrorMessage);
      });
    });
  }

  startBatch({
    directory = dirSync().name,
    pageSize = HmpbBallotPaperSize.Letter,
    imprintIdPrefix,
  }: ScanOptions = {}): BatchControl {
    const args: string[] = [
      '--device-name',
      'fujitsu',
      '--resolution',
      '200',
      `--format=${this.format}`,
      '--source=ADF Duplex',
      '--dropoutcolor',
      'Red',
      `--batch=${join(directory, `${dateStamp()}-ballot-%04d.${this.format}`)}`,
      `--batch-print`,
      `--batch-prompt`,
      // If the sheet is smaller than the given size fill in extra image space with black
      `--bgcolor=black`,

      // From `scanimage --help --device-name fujitsu`:
      //
      //   --prepick Default|Off|On [Default] [advanced]
      //       Request scanner to grab next page from ADF
      //
      // Tell the scanner to pick up the next sheet as soon as possible rather
      // than waiting for an explicit signal to begin scanning the next sheet.
      // Verified that this improves performance with the fi-8170 from 1.3s to
      // 0.8s per sheet along with `--buffermode=ON`.
      '--prepick=ON',

      // From `scanimage --help --device-name fujitsu`:
      //
      //   --buffermode Default|Off|On [Off] [advanced]
      //       Request scanner to read pages quickly from ADF into internal memory
      //
      // Tell the scanner to read image data into internal memory instead of
      // streaming over USB and waiting for the bytes to cross the wire before
      // continuing. Verified that this improves performance with the fi-8170
      // from 1.3s to 0.8s per sheet along with `--prepick=ON`.
      // '--buffermode=ON',
    ];

    if (imprintIdPrefix !== undefined) {
      // Truncate the prefix to a safe length. Then imprint the safe prefix
      // followed by a sequential index for each page in the batch.
      const safeImprintIdPrefix =
        imprintIdPrefix.length > MAX_PREFIX_LENGTH
          ? Tabulation.formatBatchId(imprintIdPrefix).substring(
              0,
              MAX_PREFIX_LENGTH
            )
          : imprintIdPrefix;
      const endorserString = `${safeImprintIdPrefix}${SEQUENTIAL_BALLOT_ID_STRING}`;

      args.push('--endorser=yes');
      args.push('--endorser-string', endorserString);
    }

    /**
     * We've occasionally seen the Fujitsu return images where HMPB timing marks are ever so
     * slightly clipped, so we add some buffer to the page height to ensure that we capture
     * everything. Scanning extra is safe because the HMPB interpreter trims any extra scan area.
     */
    const HMPB_HEIGHT_BUFFER_INCHES = 0.25;
    /**
     * The physical infeed guides of the fi-7600 and fi-8950 can be moved independently and aren't
     * guaranteed to be centered. We add a wider width margin to allow for human error that can
     * result in the page being translated left or right. Without the margin we might
     * clip timing marks.
     */
    const HMPB_WIDTH_BUFFER_INCHES = 2;
    const MM_PER_INCH = 25.4;

    function toMillimeters(inches: number): string {
      return String(Math.round(inches * MM_PER_INCH * 1000) / 1000);
    }

    const { width, height: hmpbHeight } = ballotPaperDimensions(pageSize);
    const { height: bmdbHeight } = ballotPaperDimensions(
      BmdBallotPaperSize.Vsap150Thermal
    );
    args.push(
      '--page-width',
      toMillimeters(width + HMPB_WIDTH_BUFFER_INCHES),
      '--page-height',
      toMillimeters(
        Math.max(hmpbHeight + HMPB_HEIGHT_BUFFER_INCHES, bmdbHeight)
      )
    );

    if (this.mode) {
      args.push('--mode', this.mode);
    }

    this.logger.log(
      LogEventId.FujitsuScanInit,
      'system',
      {
        message: `Calling scanimage to scan into ${directory} in format ${
          this.format
        }; scanimage ${args.map((arg) => `'${arg}'`).join(' ')}`,
      },
      debug
    );

    const scannedFiles: string[] = [];
    const results =
      deferredQueue<Result<ScannedSheetInfo | undefined, BatchScannerError>>();
    let done = false;
    const scanimage = streamExecFile('scanimage', args);

    this.logger.log(
      LogEventId.FujitsuScanInit,
      'system',
      {
        message: `'scanimage [pid=${scanimage.pid}] started'`,
      },
      debug
    );

    assert(scanimage.stdout);
    new StreamLines(scanimage.stdout).on('line', (line: string) => {
      const path = line.trim();
      this.logger.log(
        LogEventId.FujitsuScanImageScanned,
        'system',
        {
          message: `scanimage [pid=${scanimage.pid}] reported a scanned file: ${path}`,
          disposition: 'success',
        },
        debug
      );

      scannedFiles.push(path);
      if (scannedFiles.length % 2 === 0) {
        const [frontPath, backPath] = scannedFiles.slice(-2);
        results.resolve(
          ok({
            // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
            frontPath: frontPath!,
            // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
            backPath: backPath!,
            ballotAuditId:
              // Because we pass `${imprintIdPrefix}_%04ud` to --endorser-string the scanner
              // will imprint the prefix followed by a sequential index for each page in the batch,
              // starting with 0000 for the first page, then 0001 and so on.
              imprintIdPrefix !== undefined
                ? `${imprintIdPrefix}_${zeroPad(
                    scannedFiles.length / 2 - 1,
                    4
                  )}`
                : undefined,
          })
        );
      }
    });

    assert(scanimage.stderr);
    new StreamLines(scanimage.stderr).on('line', (line: string) => {
      this.logger.log(
        LogEventId.FujitsuScanMessage,
        'system',
        {
          message: `scanimage [pid=${scanimage.pid}] msg: ${line.trim()}`,
        },
        debug
      );
    });

    const exitPromise = new Promise<void>((resolve) => {
      scanimage.once('exit', (code) => {
        done = true;
        if (code !== 0 && code !== SANE_STATUS_NO_DOCS) {
          this.logger.log(
            LogEventId.FujitsuScanBatchComplete,
            'system',
            {
              message: `scanimage [pid=${scanimage.pid}] exited with code ${code}`,
              disposition: 'failure',
            },
            debug
          );
          results.resolveAll(
            err({
              code: scanimageErrorCode(code),
              message: `scanimage exited with code=${code}`,
            })
          );
        } else {
          this.logger.log(
            LogEventId.FujitsuScanBatchComplete,
            'system',
            {
              message: `scanimage [pid=${scanimage.pid}] exited with code ${code}`,
              disposition: 'success',
            },
            debug
          );
          results.resolveAll(ok(undefined));
        }
        resolve();
      });
    });

    return {
      scanSheet: async (): Promise<
        Result<ScannedSheetInfo | undefined, BatchScannerError>
      > => {
        if (results.isEmpty() && !done) {
          debug(
            'scanimage [pid=%d] sending RETURN twice to scan another sheet',
            scanimage.pid
          );
          scanimage.stdin?.write('\n\n');
        }

        return results.get();
      },

      endBatch: async (): Promise<void> => {
        if (!done) {
          done = true;
          this.logger.log(
            LogEventId.FujitsuScanBatchComplete,
            'system',
            {
              message: `scanimage [pid=${scanimage.pid}] stopping scan by closing stdin`,
              disposition: 'success',
            },
            debug
          );
          await new Promise<void>((resolve) => {
            scanimage.stdin?.end(() => resolve());
          });
        }
        await exitPromise;
      },
    };
  }
}
