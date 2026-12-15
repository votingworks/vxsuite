import { assert, assertDefined, ok, type Result } from '@votingworks/basics';
import {
  type AdjudicationReasonInfo,
  DEFAULT_MINIMUM_DETECTED_BALLOT_SCALE,
  type Id,
  mapSheet,
  type PageInterpretationWithFiles,
  type RgbaImageData,
  pollingPlaceFromElection,
  pollingPlacePrecinctIds,
  type SheetInterpretation,
  type SheetOf,
} from '@votingworks/types';
import makeDebug from 'debug';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID as uuid } from 'node:crypto';
import {
  combinePageInterpretationsForSheet,
  interpretSheetAndSaveImages,
} from '@votingworks/ballot-interpreter';
import { LogEventId, type Logger, type LogLine } from '@votingworks/logging';
import { loadImageData } from '@votingworks/image-utils';
import {
  assign,
  createMachine,
  type DoneInvokeEvent,
  type EventObject,
  interpret,
  type InterpreterFrom,
} from 'xstate';
import { waitFor } from 'xstate/lib/waitFor.js';
import type {
  BatchControl,
  BatchScanner,
  BatchScannerError,
  ScannedSheetFiles,
  ScannedSheetInfo,
  StoppedFeed,
} from './batch_scanner.ts';
import type { Workspace } from './util/workspace.ts';
import {
  describeValidationError,
  validateSheetInterpretation,
} from './validation.ts';
import type {
  BatchErrorReason,
  BatchPauseReason,
  BatchScannerMachineStatus,
} from './types.ts';

const debug = makeDebug('scan:state-machine');

const RAW_IMAGES_DIRECTORY_NAME = 'raw';

async function loadSheetImageData({
  frontPath,
  backPath,
}: ScannedSheetFiles): Promise<SheetOf<RgbaImageData>> {
  const [front, back] = await Promise.all([
    loadImageData(frontPath),
    loadImageData(backPath),
  ]);
  return [front.unsafeUnwrap(), back.unsafeUnwrap()];
}

interface BatchContext {
  control: BatchControl;
  rawImageDirectory: string;
  chunkIndex: number;
}

interface ReviewSheet {
  sheetId: Id;
  /** How many sheets the scanner fed after this one, so are above it in the output tray. */
  sheetsFedAfterCount: number;
}

interface Context {
  batchId?: Id;
  batchContext?: BatchContext;
  scannedSheet?: ScannedSheetInfo;
  pauseReason?: BatchPauseReason;
  /** Why the batch was paused before it last resumed. */
  resumedFrom?: BatchPauseReason;
  isScannerErrorActive?: boolean;
  /** Sheets awaiting review, oldest first. */
  reviewSheets: ReviewSheet[];
  error?: Error;
  errorReason?: BatchErrorReason;
}

type Event =
  | { type: 'START_BATCH' }
  | { type: 'PAUSE_BATCH' }
  | { type: 'SCANNER_PAUSED' }
  | { type: 'RESUME_BATCH' }
  | { type: 'SAVE_BATCH' }
  | { type: 'DISCARD_BATCH' }
  | { type: 'ACCEPT_SHEET' }
  | { type: 'REJECT_SHEET' };

type DoneEvent<F extends (...args: never[]) => Promise<unknown>> =
  DoneInvokeEvent<Awaited<ReturnType<F>>>;
type ErrorEvent = DoneInvokeEvent<Error>;
type ScannerResultDoneEvent = DoneInvokeEvent<
  Result<unknown, BatchScannerError>
>;
type StopFeedingDoneEvent = DoneInvokeEvent<
  Result<StoppedFeed, BatchScannerError>
>;

const assignError = assign(
  (_context: Context, event: ErrorEvent): Partial<Context> => ({
    error: event.data,
    errorReason: { type: 'internal' },
  })
);

const catchError = { target: '#error', actions: assignError } as const;

function isDisconnected(event: ScannerResultDoneEvent): boolean {
  return event.data.isErr() && event.data.err().code === 'disconnected';
}

function isDoubleFeed(event: ScannerResultDoneEvent): boolean {
  return event.data.isErr() && event.data.err().code === 'double_feed';
}

function isErrorActive(event: ScannerResultDoneEvent): boolean {
  return event.data.isErr() && event.data.err().code === 'error_active';
}

export interface BatchScannerStateMachine {
  status(): BatchScannerMachineStatus;

  startBatch(): Promise<void>;
  pauseBatch(): Promise<void>;
  resumeBatch(): Promise<void>;
  saveBatch(): Promise<void>;
  discardBatch(): Promise<void>;
  acceptSheet(): Promise<void>;
  rejectSheet(): Promise<void>;

  // Stop the state machine and release any resources it is using.
  stop(): void;
}

function buildMachine({
  scanner,
  workspace,
  logger,
  onPausedOnScanner,
}: {
  scanner: BatchScanner;
  workspace: Workspace;
  logger: Logger;
  onPausedOnScanner: () => void;
}) {
  const { store } = workspace;

  async function startScanning(
    rawImageDirectory: string,
    batchId: Id,
    chunkIndex: number
  ): Promise<BatchContext> {
    const isImprinterDetected = await scanner.isImprinterDetected();
    const isImprintingEnabled = store.getIsImprintingEnabled();
    const shouldImprint = isImprinterDetected && isImprintingEnabled;

    let message = '';
    if (isImprinterDetected) {
      message = isImprintingEnabled
        ? 'Imprinter is attached, and imprinting is enabled.'
        : 'Imprinter is attached, but imprinting is disabled.';
    } else {
      message = isImprintingEnabled
        ? 'Imprinting is enabled, but imprinter is not attached.'
        : 'Imprinter is not attached, and imprinting is disabled.';
    }
    logger.log(LogEventId.ImprinterStatus, 'system', { message });

    return {
      control: scanner.startBatch({
        directory: rawImageDirectory,
        pageSize: store.getBallotPaperSizeForElection(),
        // When imprinting, imprint an ID prefixed by the batch ID
        // and chunk index. The scanner restarts its imprint counter each time
        // we tell it to start a batch, so we add a chunk index to ensure unique
        // imprint IDs within our logical batch.
        imprintIdPrefix: shouldImprint ? `${batchId}_${chunkIndex}` : undefined,
        ejectDoubleFeeds: store.getIsDoubleFeedEjectionEnabled(),
        onDoubleFeedEjected: () => store.recordEjectedDoubleFeed(batchId),
        onPausedOnScanner,
      }),
      rawImageDirectory,
      chunkIndex,
    };
  }

  async function startBatch(batchId: Id): Promise<BatchContext> {
    const rawImageDirectory = join(
      workspace.batchImagesPath(batchId),
      RAW_IMAGES_DIRECTORY_NAME
    );
    await mkdir(rawImageDirectory, { recursive: true });
    const batchContext = await startScanning(rawImageDirectory, batchId, 0);
    void logger.logAsCurrentRole(LogEventId.ScannerBatchStarted, {
      disposition: 'success',
      message: `User has begun scanning a new batch with ID: ${batchId}`,
      batchId,
    });
    return batchContext;
  }

  async function resumeBatch({
    batchId,
    batchContext,
  }: Context): Promise<BatchContext> {
    const { control, rawImageDirectory, chunkIndex } =
      assertDefined(batchContext);
    // Since the scanner ends its "batch" internally when the tray runs out of paper,
    // we need to start a new scanner batch when resuming after that. If we
    // paused for another reason (e.g. manual pause or adjudication), then we
    // need to end the current scanner batch before starting a new one.
    await control.endBatch();
    return startScanning(
      rawImageDirectory,
      assertDefined(batchId),
      chunkIndex + 1
    );
  }

  async function interpretAndSaveSheet(
    batchId: Id,
    sheet: ScannedSheetInfo
  ): Promise<{ sheetId: Id; interpretation: SheetInterpretation }> {
    const start = Date.now();
    const sheetId = uuid();
    debug('interpreting sheet for batch %s as %s', batchId, sheetId);

    const { electionDefinition } = assertDefined(store.getElectionRecord());
    const { election } = electionDefinition;
    const {
      allowOfficialBallotsInTestMode,
      disableVerticalStreakDetection,
      markThresholds,
      minimumDetectedBallotScaleOverride,
      maxCumulativeStreakWidth,
      retryStreakWidthThreshold,
      ballotImageBitDepth,
    } = assertDefined(store.getSystemSettings());
    const pollingPlaceId = assertDefined(store.getPollingPlaceId());

    const images =
      'images' in sheet ? sheet.images : await loadSheetImageData(sheet);
    let pages: SheetOf<PageInterpretationWithFiles> =
      await interpretSheetAndSaveImages(
        {
          electionDefinition,
          validPrecinctIds: pollingPlacePrecinctIds(
            pollingPlaceFromElection(election, pollingPlaceId)
          ),
          testMode: store.getTestMode(),
          disableVerticalStreakDetection,
          adjudicationReasons: store.getAdjudicationReasons(),
          markThresholds,
          allowOfficialBallotsInTestMode,
          minimumDetectedScale:
            minimumDetectedBallotScaleOverride ??
            DEFAULT_MINIMUM_DETECTED_BALLOT_SCALE,
          maxCumulativeStreakWidth,
          retryStreakWidthThreshold,
          ballotImageBitDepth,
          dbPath: store.getBallotPositionsStore().hasPositions()
            ? store.getElectionPackageStore().getDbPath()
            : undefined,
        },
        (bs) => store.getCandidateOrderingsStore().getCandidateOrderings(bs),
        images,
        sheetId,
        workspace.batchImagesPath(batchId)
      );
    for (const { imagePath, interpretation } of pages) {
      debug(
        'interpreted %s (%s): %O',
        imagePath,
        interpretation.type,
        interpretation
      );
    }

    const validationResult = validateSheetInterpretation(
      mapSheet(pages, ({ interpretation }) => interpretation)
    );
    // @coverage-defer
    if (validationResult.isErr()) {
      const error = validationResult.err();
      const errDescription = describeValidationError(error);
      debug(
        'rejecting sheet because it would not produce a valid CVR: error=%s: %o',
        errDescription,
        error
      );
      // Replace interpretation with something that cannot be accepted
      pages = mapSheet(pages, ({ imagePath }): PageInterpretationWithFiles => ({
        imagePath,
        interpretation: {
          type: 'UnreadablePage',
          reason: `invalid CVR: ${errDescription}`,
        },
      }));
    }

    const [frontPageNumber, backPageNumber] = mapSheet(
      pages,
      ({ interpretation }) =>
        'metadata' in interpretation && 'pageNumber' in interpretation.metadata
          ? interpretation.metadata.pageNumber
          : undefined
    );
    // @coverage-defer
    if (
      frontPageNumber !== undefined &&
      backPageNumber !== undefined &&
      frontPageNumber > backPageNumber
    ) {
      pages = [pages[1], pages[0]];
    }
    const sheetInterpretation = combinePageInterpretationsForSheet(
      mapSheet(pages, ({ interpretation }) => interpretation),
      election
    );
    store.addSheet(sheetId, batchId, pages, sheet.ballotAuditId);

    debug(
      'imported sheet %s for batch %s in %dms',
      sheetId,
      batchId,
      Date.now() - start
    );
    return { sheetId, interpretation: sheetInterpretation };
  }

  function incrementLifetimeSheetCountAction(): void {
    void workspace.lifetimeSheetCounter.increment();
  }

  async function endBatch(batchContext: BatchContext): Promise<void> {
    const { control, rawImageDirectory } = batchContext;
    try {
      await control.endBatch();
    } finally {
      await rm(rawImageDirectory, { recursive: true, force: true });
    }
  }

  async function saveBatch({ batchId, batchContext }: Context): Promise<void> {
    assert(batchId !== undefined);
    await endBatch(assertDefined(batchContext));
    store.finishBatch(batchId);
    const batch = store.getBatch(batchId);
    void logger.logAsCurrentRole(LogEventId.ScannerBatchEnded, {
      disposition: 'success',
      message: `Scanning batch ${batch.id} successfully completed scanning ${batch.count} sheets.`,
      batchId: batch.id,
      sheetCount: batch.count,
      scanningEndedAt: batch.endedAt,
    });
  }

  async function discardBatch({
    batchId,
    batchContext,
  }: Context): Promise<void> {
    assert(batchId !== undefined);
    if (batchContext) await endBatch(batchContext);
    await rm(workspace.batchImagesPath(batchId), {
      recursive: true,
      force: true,
    });
    store.discardBatch(batchId);
  }

  const clearBatch = assign<Context, Event>({
    batchId: undefined,
    batchContext: undefined,
    scannedSheet: undefined,
    pauseReason: undefined,
    resumedFrom: undefined,
    isScannerErrorActive: undefined,
    reviewSheets: [],
  });

  const clearError = assign<Context, Event>({
    error: undefined,
    errorReason: undefined,
  });

  function logScannerError(_context: Context, event: ScannerResultDoneEvent) {
    const { code, message } = event.data.unsafeUnwrapErr();
    logger.log(LogEventId.ScannerEvent, 'system', {
      message: `Scanner reported an error: ${code} (${message})`,
      disposition: 'failure',
    });
  }

  const recordScannerError = [
    assign<Context, ScannerResultDoneEvent>({
      errorReason: (_context, event) => {
        const { code } = event.data.unsafeUnwrapErr();
        assert(code !== 'disconnected');
        return { type: 'scanner', code };
      },
    }),
    logScannerError,
  ];

  function manualPauseReason(): BatchPauseReason {
    return { type: 'manual', uncountedSheetCount: 0 };
  }

  const recordManualPause = assign<Context, { type: 'PAUSE_BATCH' }>({
    pauseReason: manualPauseReason,
  });

  const recordScannerPause = assign<Context, { type: 'SCANNER_PAUSED' }>({
    pauseReason: manualPauseReason,
  });

  function isManuallyPaused(context: Context): boolean {
    return context.pauseReason?.type === 'manual';
  }

  function isReviewPending(context: Context): boolean {
    return context.reviewSheets.length > 0;
  }

  function canFinishFeeding(context: Context): boolean {
    return context.batchContext?.control.finishFeeding !== undefined;
  }

  /**
   * Starts finishing the feed at a manual pause or once a sheet needs review; `finishingFeed`
   * awaits the result. A pause drops sheets that start feeding after it.
   */
  function finishFeeding(context: Context): void {
    if (isManuallyPaused(context) || isReviewPending(context)) {
      void context.batchContext?.control.finishFeeding?.({
        dropLaterSheets: isManuallyPaused(context),
      });
    }
  }

  const countSheetFedAfterReviews = assign<
    Context,
    DoneEvent<BatchControl['scanSheet']>
  >({
    reviewSheets: (context) =>
      context.reviewSheets.map((sheet) => ({
        ...sheet,
        sheetsFedAfterCount: sheet.sheetsFedAfterCount + 1,
      })),
  });

  const queueSheetForReview = assign<
    Context,
    DoneEvent<typeof interpretAndSaveSheet>
  >({
    reviewSheets: (context, event) => [
      ...context.reviewSheets,
      { sheetId: event.data.sheetId, sheetsFedAfterCount: 0 },
    ],
  });

  function deleteReviewedSheet(context: Context): void {
    store.deleteSheet(assertDefined(context.reviewSheets[0]).sheetId);
  }

  return createMachine<Context, Event>({
    id: 'batch_scanner',
    strict: true,
    predictableActionArguments: true,

    context: { reviewSheets: [] },

    // A pause on the scanner changes nothing once a pause or review is already finishing the feed.
    on: { SCANNER_PAUSED: {} },

    initial: 'idle',
    states: {
      idle: {
        id: 'idle',
        entry: [clearBatch, clearError],
        on: {
          START_BATCH: {
            target: 'startingBatch',
            actions: assign((_context) => ({ batchId: store.addBatch() })),
          },
        },
      },

      startingBatch: {
        invoke: {
          src: (context) => startBatch(assertDefined(context.batchId)),
          onDone: [
            {
              cond: isManuallyPaused,
              target: 'paused',
              actions: assign(
                (_context, event: DoneEvent<typeof startBatch>) => ({
                  batchContext: event.data,
                })
              ),
            },
            {
              target: 'scanningSheet',
              actions: assign(
                (_context, event: DoneEvent<typeof startBatch>) => ({
                  batchContext: event.data,
                })
              ),
            },
          ],
          onError: catchError,
        },
        on: {
          PAUSE_BATCH: { actions: recordManualPause },
        },
      },

      scanningSheet: {
        id: 'scanningSheet',
        entry: [
          assign({
            scannedSheet: undefined,
          }),
          finishFeeding,
        ],
        on: {
          PAUSE_BATCH: {
            cond: (context) => !isReviewPending(context),
            actions: [recordManualPause, finishFeeding],
          },
          SCANNER_PAUSED: {
            cond: (context) => !isReviewPending(context),
            actions: [recordScannerPause, finishFeeding],
          },
        },
        invoke: {
          src: (context) =>
            assertDefined(context.batchContext).control.scanSheet(),
          onDone: [
            {
              cond: (context, event: ScannerResultDoneEvent) =>
                isDisconnected(event) &&
                assertDefined(context.batchContext).chunkIndex === 0,
              target: 'discardingUnstartedBatch',
              actions: logScannerError,
            },
            {
              cond: (_context, event: ScannerResultDoneEvent) =>
                isDisconnected(event),
              target: 'paused',
              actions: [
                logScannerError,
                assign({
                  pauseReason: (_context) => ({
                    type: 'manual',
                    uncountedSheetCount: 0,
                  }),
                }),
              ],
            },
            {
              cond: (context, event: ScannerResultDoneEvent) =>
                isErrorActive(event) &&
                assertDefined(context.batchContext).chunkIndex > 0,
              target: 'paused',
              actions: [
                logScannerError,
                assign({
                  pauseReason: (context) => {
                    const resumedFrom = assertDefined(context.resumedFrom);
                    return resumedFrom.type === 'review' ||
                      resumedFrom.type === 'manual'
                      ? { ...resumedFrom, uncountedSheetCount: 0 }
                      : resumedFrom;
                  },
                  isScannerErrorActive: (_context) => true,
                }),
              ],
            },
            {
              cond: (context, event: ScannerResultDoneEvent) =>
                isDoubleFeed(event) &&
                canFinishFeeding(context) &&
                isReviewPending(context),
              target: 'finishingFeed',
              actions: logScannerError,
            },
            {
              cond: (_context, event: ScannerResultDoneEvent) =>
                isDoubleFeed(event),
              target: 'paused',
              actions: [
                logScannerError,
                assign({
                  pauseReason: (_context) => ({ type: 'double-feed' }),
                }),
              ],
            },
            {
              cond: (_context, event: DoneEvent<BatchControl['scanSheet']>) =>
                event.data.isErr(),
              target: 'error',
              actions: recordScannerError,
            },
            {
              cond: (context, event: DoneEvent<BatchControl['scanSheet']>) =>
                event.data.unsafeUnwrap() === undefined &&
                canFinishFeeding(context) &&
                (isManuallyPaused(context) || isReviewPending(context)),
              target: 'finishingFeed',
            },
            {
              cond: (_context, event: DoneEvent<BatchControl['scanSheet']>) =>
                event.data.unsafeUnwrap() === undefined,
              target: 'paused',
              actions: assign({
                pauseReason: (_context) => ({ type: 'tray-empty' }),
              }),
            },
            {
              target: 'interpretingSheet',
              actions: [
                countSheetFedAfterReviews,
                assign({
                  scannedSheet: (
                    _context,
                    event: DoneEvent<BatchControl['scanSheet']>
                  ) => event.data.unsafeUnwrap(),
                }),
              ],
            },
          ],
          onError: catchError,
        },
      },

      discardingUnstartedBatch: {
        invoke: {
          src: discardBatch,
          onDone: '#idle',
          onError: catchError,
        },
      },

      interpretingSheet: {
        on: {
          PAUSE_BATCH: {
            cond: (context) => !isReviewPending(context),
            actions: [recordManualPause, finishFeeding],
          },
          SCANNER_PAUSED: {
            cond: (context) => !isReviewPending(context),
            actions: [recordScannerPause, finishFeeding],
          },
        },
        invoke: {
          src: (context) =>
            interpretAndSaveSheet(
              assertDefined(context.batchId),
              assertDefined(context.scannedSheet)
            ),
          onDone: [
            {
              cond: (context, event: DoneEvent<typeof interpretAndSaveSheet>) =>
                event.data.interpretation.type === 'ValidSheet' &&
                isManuallyPaused(context) &&
                !canFinishFeeding(context),
              target: 'paused',
              actions: incrementLifetimeSheetCountAction,
            },
            {
              cond: (
                _context,
                event: DoneEvent<typeof interpretAndSaveSheet>
              ) => event.data.interpretation.type === 'ValidSheet',
              target: 'scanningSheet',
              actions: incrementLifetimeSheetCountAction,
            },
            {
              cond: canFinishFeeding,
              target: 'scanningSheet',
              actions: queueSheetForReview,
            },
            {
              target: 'stoppingForReview',
              actions: [
                queueSheetForReview,
                assign({
                  pauseReason: (context) => ({
                    type: 'review',
                    uncountedSheetCount: 0,
                    isFromManualPause: isManuallyPaused(context),
                    doubleFed: false,
                  }),
                }),
              ],
            },
          ],
          onError: catchError,
        },
      },

      finishingFeed: {
        invoke: {
          src: (context): Promise<Result<StoppedFeed, BatchScannerError>> => {
            const { control } = assertDefined(context.batchContext);
            assert(control.finishFeeding);
            return control.finishFeeding({
              dropLaterSheets: isManuallyPaused(context),
            });
          },
          onDone: [
            {
              cond: (_context, event: StopFeedingDoneEvent) =>
                event.data.isErr(),
              target: 'error',
              actions: recordScannerError,
            },
            {
              cond: (context) => !isReviewPending(context),
              target: 'paused',
              actions: assign({
                pauseReason: (_context, event: StopFeedingDoneEvent) => {
                  const { uncountedSheetCount, doubleFed } =
                    event.data.unsafeUnwrap();
                  return doubleFed
                    ? { type: 'double-feed' }
                    : { type: 'manual', uncountedSheetCount };
                },
              }),
            },
            {
              target: 'sheetNeedsReview',
              actions: assign((context, event: StopFeedingDoneEvent) => {
                const { uncountedSheetCount, doubleFed } =
                  event.data.unsafeUnwrap();
                return {
                  pauseReason: {
                    type: 'review',
                    uncountedSheetCount,
                    isFromManualPause: isManuallyPaused(context),
                    doubleFed,
                  },
                  reviewSheets: context.reviewSheets.map((sheet) => ({
                    ...sheet,
                    sheetsFedAfterCount:
                      sheet.sheetsFedAfterCount + uncountedSheetCount,
                  })),
                };
              }),
            },
          ],
          onError: catchError,
        },
      },

      stoppingForReview: {
        invoke: {
          src: async (
            context
          ): Promise<Result<StoppedFeed, BatchScannerError>> =>
            (await assertDefined(
              context.batchContext
            ).control.stopFeeding?.()) ??
            ok({ uncountedSheetCount: 0, doubleFed: false }),
          onDone: [
            {
              cond: (_context, event: StopFeedingDoneEvent) =>
                event.data.isErr(),
              target: 'error',
              actions: recordScannerError,
            },
            {
              target: 'sheetNeedsReview',
              actions: assign({
                pauseReason: (context, event: StopFeedingDoneEvent) => {
                  assert(context.pauseReason?.type === 'review');
                  return {
                    ...context.pauseReason,
                    ...event.data.unsafeUnwrap(),
                  };
                },
              }),
            },
          ],
          onError: catchError,
        },
      },

      sheetNeedsReview: {
        always: {
          cond: (context) => !isReviewPending(context),
          target: 'paused',
        },
        on: {
          ACCEPT_SHEET: {
            actions: [
              incrementLifetimeSheetCountAction,
              assign({
                reviewSheets: (context) => context.reviewSheets.slice(1),
              }),
            ],
          },
          REJECT_SHEET: {
            actions: [
              deleteReviewedSheet,
              assign({
                reviewSheets: (context) => context.reviewSheets.slice(1),
              }),
            ],
          },
        },
      },

      paused: {
        initial: 'paused',
        states: {
          paused: {
            on: {
              RESUME_BATCH: 'resuming',
              SAVE_BATCH: 'saving',
              DISCARD_BATCH: 'discarding',
            },
          },
          resuming: {
            invoke: {
              src: resumeBatch,
              onDone: {
                target: '#scanningSheet',
                actions: assign(
                  (context, event: DoneEvent<typeof resumeBatch>) => ({
                    pauseReason: undefined,
                    resumedFrom: context.pauseReason,
                    isScannerErrorActive: undefined,
                    batchContext: event.data,
                  })
                ),
              },
              onError: catchError,
            },
          },
          saving: {
            invoke: {
              src: saveBatch,
              onDone: '#idle',
              onError: catchError,
            },
          },
          discarding: {
            invoke: {
              src: discardBatch,
              onDone: '#idle',
              onError: catchError,
            },
          },
        },
      },

      error: {
        id: 'error',
        initial: 'error',
        states: {
          error: {
            on: {
              DISCARD_BATCH: 'discarding',
            },
          },
          discarding: {
            invoke: {
              src: discardBatch,
              onDone: '#idle',
              onError: { target: 'error', actions: assignError },
            },
          },
        },
      },
    },
  });
}

const SCANNING_STATES = [
  'startingBatch',
  'scanningSheet',
  'discardingUnstartedBatch',
  'interpretingSheet',
  'finishingFeed',
  'stoppingForReview',
] as const;

/** Longer than a DeskPro's worst-case connect or stop, which can outlast `waitFor`'s 10 s default. */
const SCANNER_WAIT_OPTIONS = { timeout: 5 * 60_000 } as const;

function isEventUserAction(event: EventObject): boolean {
  return [
    'START_BATCH',
    'PAUSE_BATCH',
    'RESUME_BATCH',
    'SAVE_BATCH',
    'DISCARD_BATCH',
    'ACCEPT_SHEET',
    'REJECT_SHEET',
  ].includes(event.type);
}

export function cleanLogData(key: string, value: unknown): unknown {
  if (value === undefined) {
    return 'undefined';
  }
  if (value instanceof Error) {
    return { ...value, message: value.message, stack: value.stack };
  }
  // Protect voter privacy
  if (key === 'reasons') {
    return (value as AdjudicationReasonInfo[]).map((reason) => reason.type);
  }
  // Hide large values, and ballot images for voter privacy
  if (key === 'control' || key === 'images') {
    return '[hidden]';
  }
  return value;
}

function setupLogging(
  machineService: InterpreterFrom<typeof buildMachine>,
  logger: Logger
) {
  machineService
    .onEvent(async (event) => {
      const eventString = JSON.stringify(event, cleanLogData);
      if (isEventUserAction(event)) {
        await logger.logAsCurrentRole(
          LogEventId.ScannerEvent,
          { message: `Event: ${event.type}`, eventObject: eventString },
          // @coverage-exclude
          () => debug(`Event: ${eventString}`)
        );
      } else {
        logger.log(
          LogEventId.ScannerEvent,
          'system',
          { message: `Event: ${event.type}`, eventObject: eventString },
          () => debug(`Event: ${eventString}`)
        );
      }
    })
    .onChange((context, previousContext) => {
      // @coverage-exclude
      if (!previousContext) return;
      const changed = Object.entries(context).filter(
        ([key, value]) => previousContext[key as keyof Context] !== value
      );
      if (changed.length === 0) return;
      const contextString = JSON.stringify(
        Object.fromEntries(changed),
        cleanLogData
      );
      logger.log(
        LogEventId.ScannerStateChanged,
        'system',
        {
          message: `Context updated`,
          changedFields: contextString,
        },
        () => debug(`Context updated: ${contextString}`)
      );
    })
    .onTransition((state) => {
      logger.log(
        LogEventId.ScannerStateChanged,
        'system',
        {
          message: `Transitioned to: ${JSON.stringify(state.value)}`,
          newState: JSON.stringify(state.value),
        },
        (logLine: LogLine) => debug(logLine.message)
      );
    });
}

/**
 * Creates the state machine for the batch scanner.
 *
 * The machine tracks the state of the app as it drives the scanner, scanning
 * and interpreting ballots in batches, using the batch scanner API as the
 * source of truth for the state of the scanner itself.
 *
 * The machine transitions between states in response to commands as well as in
 * response to events from the scanner.
 *
 * It's implemented using XState (https://xstate.js.org/docs/).
 */
export function createBatchScannerStateMachine({
  scanner,
  workspace,
  logger,
}: {
  scanner: BatchScanner;
  workspace: Workspace;
  logger: Logger;
}): BatchScannerStateMachine {
  const machineService = interpret(
    buildMachine({
      scanner,
      workspace,
      logger,
      onPausedOnScanner: () => machineService.send('SCANNER_PAUSED'),
    })
  ).start();
  setupLogging(machineService, logger);

  return {
    status(): BatchScannerMachineStatus {
      const { state } = machineService;
      const {
        batchId,
        pauseReason,
        isScannerErrorActive,
        errorReason,
        reviewSheets,
      } = state.context;
      // We use state.matches as recommended by the XState docs. This allows
      // us to add new substates to a state without breaking these checks.
      if (state.matches('idle')) {
        return { state: 'idle' };
      }
      const isScanning = SCANNING_STATES.some((scanningState) =>
        state.matches(scanningState)
      );
      const [reviewSheet] = reviewSheets;
      if (reviewSheet && (isScanning || state.matches('sheetNeedsReview'))) {
        return {
          state: 'needsReview',
          batchId: assertDefined(batchId),
          sheetId: reviewSheet.sheetId,
          sheetsAboveCount: reviewSheet.sheetsFedAfterCount,
          reviewSheetCount: reviewSheets.length,
          isScanningRemainingSheets: isScanning,
          uncountedSheetCount:
            pauseReason?.type === 'review'
              ? pauseReason.uncountedSheetCount
              : 0,
          isFromManualPause:
            pauseReason?.type === 'review' && pauseReason.isFromManualPause,
        };
      }
      if (isScanning) {
        return { state: 'scanning', batchId: assertDefined(batchId) };
      }
      if (state.matches('paused')) {
        return {
          state: 'paused',
          batchId: assertDefined(batchId),
          pauseReason: assertDefined(pauseReason),
          ...(isScannerErrorActive ? { isScannerErrorActive } : {}),
        };
      }
      if (state.matches('error')) {
        return {
          state: 'error',
          batchId: assertDefined(batchId),
          errorReason: assertDefined(errorReason),
        };
      }
      // @coverage-exclude
      throw new Error(`Unexpected state: ${JSON.stringify(state.value)}`);
    },

    async startBatch() {
      machineService.send('START_BATCH');
      await waitFor(
        machineService,
        (state) => !state.matches('startingBatch'),
        SCANNER_WAIT_OPTIONS
      );
    },

    async pauseBatch() {
      machineService.send('PAUSE_BATCH');
      await waitFor(
        machineService,
        (state) =>
          !SCANNING_STATES.some((scanningState) =>
            state.matches(scanningState)
          ),
        SCANNER_WAIT_OPTIONS
      );
    },

    async resumeBatch() {
      machineService.send('RESUME_BATCH');
      await waitFor(
        machineService,
        (state) => !state.matches('paused.resuming'),
        SCANNER_WAIT_OPTIONS
      );
    },

    async saveBatch() {
      machineService.send('SAVE_BATCH');
      await waitFor(
        machineService,
        (state) => !state.matches('paused.saving'),
        SCANNER_WAIT_OPTIONS
      );
    },

    async discardBatch() {
      machineService.send('DISCARD_BATCH');
      await waitFor(
        machineService,
        (state) =>
          !(
            state.matches('paused.discarding') ||
            state.matches('error.discarding')
          ),
        SCANNER_WAIT_OPTIONS
      );
    },

    acceptSheet() {
      machineService.send('ACCEPT_SHEET');
      return Promise.resolve();
    },

    rejectSheet() {
      machineService.send('REJECT_SHEET');
      return Promise.resolve();
    },

    stop() {
      machineService.stop();
    },
  };
}
