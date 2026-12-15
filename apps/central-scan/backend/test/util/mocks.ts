import {
  err,
  ok,
  type Optional,
  type Result,
  throwIllegalValue,
} from '@votingworks/basics';
import type {
  BatchControl,
  BatchScanner,
  BatchScannerError,
  ScannedSheetInfo,
  ScanOptions,
  StoppedFeed,
} from '../../src/batch_scanner.ts';

type ScanSessionStep =
  | { type: 'sheet'; sheet: ScannedSheetInfo; onScanned: () => void }
  | { type: 'error'; error: BatchScannerError }
  | { type: 'crash'; error: Error }
  | { type: 'wait'; promise: Promise<void>; onWaiting: () => void };

/**
 * Represents a scanner session, but doesn't actually run anything.
 */
class ScannerSessionPlan {
  private readonly steps: ScanSessionStep[] = [];
  private ended = false;
  private stopFeedingResult?: Result<StoppedFeed, BatchScannerError>;
  private finishFeedingResult?: Result<StoppedFeed, BatchScannerError>;
  private readonly finishFeedingOptions: Array<{ dropLaterSheets: boolean }> =
    [];
  private scanOptions?: ScanOptions;

  getStep(index: number): Optional<ScanSessionStep> {
    return this.steps[index];
  }

  /**
   * Adds a scanning step to the session.
   */
  sheet(sheet: ScannedSheetInfo, onScanned: () => void = () => {}): this {
    if (this.ended) {
      throw new Error('cannot add a sheet scan step to an ended session');
    }
    this.steps.push({ type: 'sheet', sheet, onScanned });
    return this;
  }

  /**
   * Adds a step where the scanner reports an error.
   */
  error(error: BatchScannerError): this {
    if (this.ended) {
      throw new Error('cannot add an error step to an ended session');
    }
    this.steps.push({ type: 'error', error });
    return this;
  }

  /**
   * Adds a step where `scanSheet` rejects unexpectedly.
   */
  crash(error: Error): this {
    if (this.ended) {
      throw new Error('cannot add a crash step to an ended session');
    }
    this.steps.push({ type: 'crash', error });
    return this;
  }

  waitFor(promise: Promise<void>, onWaiting: () => void = () => {}): this {
    if (this.ended) {
      throw new Error('cannot add a wait step to an ended session');
    }
    this.steps.push({ type: 'wait', promise, onWaiting });
    return this;
  }

  /**
   * Makes the session support `stopFeeding`, reporting this many sheets fed but not returned.
   */
  stopFeedingLeaves(uncountedSheetCount: number, doubleFed = false): this {
    this.stopFeedingResult = ok({ uncountedSheetCount, doubleFed });
    return this;
  }

  /**
   * Makes the session support `stopFeeding`, reporting that the scanner won't stop.
   */
  stopFeedingFails(error: BatchScannerError): this {
    this.stopFeedingResult = err(error);
    return this;
  }

  getStopFeedingResult(): Optional<Result<StoppedFeed, BatchScannerError>> {
    return this.stopFeedingResult;
  }

  /**
   * Makes the session support `finishFeeding`, which leaves the remaining steps to scan and reports
   * this many sheets fed but not returned.
   */
  finishFeedingLeaves(uncountedSheetCount: number, doubleFed = false): this {
    this.finishFeedingResult = ok({ uncountedSheetCount, doubleFed });
    return this;
  }

  /**
   * Makes the session support `finishFeeding`, reporting that the scanner won't stop.
   */
  finishFeedingFails(error: BatchScannerError): this {
    this.finishFeedingResult = err(error);
    return this;
  }

  /** Records the options of a `finishFeeding` call. */
  recordFinishFeeding(options: { dropLaterSheets: boolean }): void {
    this.finishFeedingOptions.push(options);
  }

  /** The options of each `finishFeeding` call so far. */
  get finishFeedingCalls(): ReadonlyArray<{ dropLaterSheets: boolean }> {
    return this.finishFeedingOptions;
  }

  getFinishFeedingResult(): Optional<Result<StoppedFeed, BatchScannerError>> {
    return this.finishFeedingResult;
  }

  end(): void {
    this.ended = true;
  }

  /** Records the options the batch was started with. */
  recordScanOptions(options: ScanOptions): void {
    this.scanOptions = options;
  }

  /** Acts like the operator pausing the batch on the scanner itself. */
  pauseOnScanner(): void {
    this.scanOptions?.onPausedOnScanner?.();
  }

  *[Symbol.iterator](): IterableIterator<ScanSessionStep> {
    if (!this.ended) {
      throw new Error(
        'session has not been ended; please call `session.end()` before using it'
      );
    }

    yield* this.steps;
  }
}

export interface MockScanner extends BatchScanner {
  withNextScannerSession(): ScannerSessionPlan;
}

/**
 * Makes a mock scanner where you can define your own sessions.
 *
 * @example
 *
 * const scanner = makeMockScanner()
 * scanner.withNextScannerSession()
 *   .scan('/path/to/image01.png')
 *   .scan('/path/to/image02.png')
 *   .end()
 *
 * // do something to trigger a scan
 */
export function makeMockScanner(): MockScanner {
  let nextScannerSession: ScannerSessionPlan | undefined;

  return {
    isAttached(): boolean {
      return true;
    },

    canEjectDoubleFeeds(): boolean {
      return false;
    },

    async isImprinterDetected(): Promise<boolean> {
      return Promise.resolve(false);
    },

    startBatch(scanOptions: ScanOptions = {}): BatchControl {
      const session = nextScannerSession;
      nextScannerSession = undefined;
      let stepIndex = 0;

      if (!session) {
        throw new Error(
          'no session registered; call scanner.withNextScannerSession() to define the next session'
        );
      }

      session.recordScanOptions(scanOptions);
      const stopFeedingResult = session.getStopFeedingResult();
      const finishFeedingResult = session.getFinishFeedingResult();
      return {
        ...(finishFeedingResult === undefined
          ? {}
          : {
              finishFeeding: (options: { dropLaterSheets: boolean }) => {
                session.recordFinishFeeding(options);
                return Promise.resolve(finishFeedingResult);
              },
            }),
        ...(stopFeedingResult === undefined
          ? {}
          : {
              stopFeeding: (): Promise<
                Result<StoppedFeed, BatchScannerError>
              > => {
                stepIndex = Infinity;
                return Promise.resolve(stopFeedingResult);
              },
            }),
        scanSheet: async (): Promise<
          Result<ScannedSheetInfo | undefined, BatchScannerError>
        > => {
          let step = session.getStep(stepIndex);
          stepIndex += 1;
          while (step?.type === 'wait') {
            step.onWaiting();
            await step.promise;
            step = session.getStep(stepIndex);
            stepIndex += 1;
          }

          if (!step) {
            return ok(undefined);
          }

          switch (step.type) {
            case 'sheet':
              step.onScanned();
              return ok(step.sheet);

            case 'error':
              return err(step.error);

            case 'crash':
              throw step.error;

            default:
              throwIllegalValue(step);
          }
        },

        // eslint-disable-next-line @typescript-eslint/require-await
        endBatch: async (): Promise<void> => {
          stepIndex = Infinity;
        },
      };
    },

    /**
     * Gets the next scanner session to be used when `startBatch` is called.
     */
    withNextScannerSession(): ScannerSessionPlan {
      if (!nextScannerSession) {
        nextScannerSession = new ScannerSessionPlan();
      }
      return nextScannerSession;
    },
  };
}
