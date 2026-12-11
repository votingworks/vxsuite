import * as fs from 'node:fs';
import { err, ok, type Result } from '@votingworks/basics';
import type {
  BatchControl,
  BatchScanner,
  BatchScannerError,
  ScannedSheetInfo,
} from './batch_scanner.ts';

export interface MockBatchScannerApi {
  addSheets(sheets: readonly ScannedSheetInfo[]): void;
  getStatus(): { sheetCount: number; errorQueued: boolean };
  clearSheets(): void;
  setCopies(copies: number): void;
  setErrorQueued(errorQueued: boolean): void;
  /** Directory for writing temporary ballot images. */
  imageDir: string;
}

/**
 * A mock batch scanner for dev-dock use. PDFs loaded via the dev dock are
 * converted to image pairs and written to {@link imageDir}, then enqueued.
 * When the user clicks to scan a new batch, the scanner state machine calls
 * `startBatch()`, which returns sheets from the queue. Sheets in the queue are
 * consumed as they are scanned. Use `clearSheets()` to reset and clean up
 * temporary files.
 *
 * `setCopies(n)` scales the stack: each queued sheet is scanned `n` times,
 * simulating a larger stack (and therefore a longer scanning window). It
 * applies to sheets already in the queue and takes effect on the next
 * `scanSheet()` call. `getStatus()` reports the scaled sheet count.
 *
 * `setErrorQueued(true)` queues a one-shot scanner error: the next attempt to
 * scan a sheet fails, whether mid-batch or when opening the next scan session.
 * This exercises the batch error flow; retrying succeeds since the error is
 * consumed. `setErrorQueued(false)` cancels a queued error.
 *
 * Images are stored in the provided directory rather than a random temp
 * directory, so previous runs' files are cleaned up on startup.
 */
export class MockBatchScanner implements BatchScanner, MockBatchScannerApi {
  private queue: ScannedSheetInfo[] = [];
  private copies = 1;
  private copiesScannedOfCurrentSheet = 0;
  private pendingError?: BatchScannerError;

  private readonly imageDirPath: string;

  constructor(imageDirPath: string) {
    this.imageDirPath = imageDirPath;

    // Wipe any leftover images from a previous run
    fs.rmSync(this.imageDirPath, { recursive: true, force: true });
    fs.mkdirSync(this.imageDirPath, { recursive: true });
  }

  get imageDir(): string {
    return this.imageDirPath;
  }

  isAttached(): boolean {
    return true;
  }

  canEjectDoubleFeeds(): boolean {
    return false;
  }

  isImprinterDetected(): Promise<boolean> {
    return Promise.resolve(false);
  }

  addSheets(sheets: readonly ScannedSheetInfo[]): void {
    this.queue.push(...sheets);
  }

  getStatus(): { sheetCount: number; errorQueued: boolean } {
    return {
      sheetCount:
        this.queue.length * this.copies - this.copiesScannedOfCurrentSheet,
      errorQueued: this.pendingError !== undefined,
    };
  }

  setCopies(copies: number): void {
    this.copies = copies;
    if (this.queue.length > 0 && this.copiesScannedOfCurrentSheet >= copies) {
      this.queue.shift();
      this.copiesScannedOfCurrentSheet = 0;
    }
  }

  clearSheets(): void {
    this.queue = [];
    this.copiesScannedOfCurrentSheet = 0;
    this.pendingError = undefined;
    fs.rmSync(this.imageDirPath, { recursive: true, force: true });
    fs.mkdirSync(this.imageDirPath, { recursive: true });
  }

  setErrorQueued(errorQueued: boolean): void {
    this.pendingError = errorQueued
      ? { code: 'scan_failed', message: 'simulated scanner error' }
      : undefined;
  }

  /* eslint-disable @typescript-eslint/require-await */
  startBatch(): BatchControl {
    let ended = false;

    return {
      scanSheet: async (): Promise<
        Result<ScannedSheetInfo | undefined, BatchScannerError>
      > => {
        if (this.pendingError) {
          const error = this.pendingError;
          this.pendingError = undefined;
          return err(error);
        }
        if (ended) {
          return ok(undefined);
        }
        const sheet = this.queue[0];
        if (sheet === undefined) {
          return ok(undefined);
        }
        this.copiesScannedOfCurrentSheet += 1;
        if (this.copiesScannedOfCurrentSheet >= this.copies) {
          this.queue.shift();
          this.copiesScannedOfCurrentSheet = 0;
        }
        return ok(sheet);
      },

      endBatch: async (): Promise<void> => {
        ended = true;
      },
    };
  }
  /* eslint-enable @typescript-eslint/require-await */
}
