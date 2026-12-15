import {
  findTimingMarkGrid,
  saveSheetImages,
} from '@votingworks/ballot-interpreter';
import { runPeriodicTask } from '@votingworks/backend/hwta';
import { extractErrorMessage, throwIllegalValue } from '@votingworks/basics';
import { LogEventId } from '@votingworks/logging';
import type { ScannerEvent } from '@votingworks/pdi-scanner';
import { type GrayImageData, mapSheet, type SheetOf } from '@votingworks/types';
import {
  BooleanEnvironmentVariableName,
  isFeatureFlagEnabled,
} from '@votingworks/utils';
import { DateTime } from 'luxon';
import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  analyzeScannedPage,
  type ScannedPageAnalysis,
  writeScanPageAnalyses,
} from '../analysis/scan.ts';
import type { ScanningMode, ServerContext } from '../context.ts';

export const LOOP_INTERVAL_MS = 100;
export const DELAY_AFTER_ACCEPT_MS = 2_500;
export const DELAY_AFTER_SCANNER_ERROR_MS = 5_000;

type ActiveScanningMode = Exclude<ScanningMode, 'disabled'>;

type ScannerTaskState =
  | { readonly status: 'disconnected' }
  | { readonly status: 'coolingDown'; readonly until: DateTime }
  | { readonly status: 'disabled' }
  | { readonly status: 'waitingForPaper'; readonly mode: ActiveScanningMode }
  | { readonly status: 'processing'; readonly mode: ActiveScanningMode }
  | {
      readonly status: 'ejectPending';
      readonly mode: ActiveScanningMode;
      readonly at: DateTime;
    };

const EJECTED_MESSAGES: Record<ActiveScanningMode, string> = {
  'shoe-shine': 'Ejected document to re-scan',
  'manual-front': 'Ejected document to front',
  'manual-rear': 'Ejected document to rear',
};

function connectedMode(state: ScannerTaskState): ScanningMode | undefined {
  switch (state.status) {
    case 'disconnected':
    case 'coolingDown':
      return undefined;
    case 'disabled':
      return 'disabled';
    case 'waitingForPaper':
    case 'processing':
    case 'ejectPending':
      return state.mode;
    default:
      throwIllegalValue(state, 'status');
  }
}

export async function runScannerTask({
  usbDrive,
  scannerTask,
  logger,
  scannerClient,
  workspace,
}: ServerContext): Promise<void> {
  let state: ScannerTaskState = { status: 'disconnected' };

  /** Reads `state` without the narrowing TypeScript keeps across `await`s. */
  function getState(): ScannerTaskState {
    return state;
  }

  function setStatusMessage(message: string) {
    workspace.store.setElectricalTestingStatusMessage('scanner', message);
  }

  function failAndCoolDown(message: string, error: unknown) {
    setStatusMessage(`${message}: ${extractErrorMessage(error)}`);
    state = {
      status: 'coolingDown',
      until: DateTime.now().plus({
        milliseconds: DELAY_AFTER_SCANNER_ERROR_MS,
      }),
    };
  }

  /** Ejects paper per `mode`; returns whether paper was present. */
  async function ejectPaper(mode: ActiveScanningMode): Promise<boolean> {
    switch (mode) {
      case 'shoe-shine':
        return await scannerClient.ejectAndRescanPaperIfPresent();
      case 'manual-front':
        return await scannerClient.ejectPaper('toFront');
      case 'manual-rear':
        return await scannerClient.ejectPaper('toRear');
      default:
        throwIllegalValue(mode);
    }
  }

  async function disconnect(): Promise<void> {
    state = { status: 'disconnected' };
    if (scannerClient.isConnected()) {
      await scannerClient.disconnect();
    }
  }

  async function recordScannedSheet(
    images: SheetOf<GrayImageData>,
    scannedAt: DateTime
  ): Promise<void> {
    const { session } = scannerTask.getState();
    const [front, back] = images;
    setStatusMessage(
      `Scanned sheet: front=${front.width}×${front.height}, back=${back.width}×${back.height}`
    );

    const sheetId = `electrical-testing-${scannedAt
      .toISO()
      .replaceAll(':', '-')}`;
    const savedImagePaths = await saveSheetImages({
      sheetId,
      ballotImagesPath: workspace.ballotImagesPath,
      images,
    });

    let analyses: SheetOf<ScannedPageAnalysis> | undefined;
    try {
      analyses = await mapSheet(images, async (image) =>
        analyzeScannedPage(await findTimingMarkGrid(image))
      );
    } catch (error) {
      // Keep the images in the session even when analysis fails.
      setStatusMessage(
        `Failed to detect timing mark grid: ${extractErrorMessage(error)}`
      );
    }

    const droppedSheet = session.addSheetAnalysis(
      mapSheet(savedImagePaths, (path, _side, index) => ({
        path,
        analysis: analyses?.[index],
      }))
    );

    for (const { path } of droppedSheet ?? []) {
      try {
        await unlink(path);
      } catch (error) {
        logger.log(LogEventId.ClearedBallotData, 'system', {
          disposition: 'failure',
          message: `Failed to delete image at path ${path}: ${extractErrorMessage(
            error
          )}`,
        });
      }
    }

    if (
      !analyses ||
      !isFeatureFlagEnabled(
        BooleanEnvironmentVariableName.ENABLE_HARDWARE_TEST_APP_INTERNAL_FUNCTIONS
      )
    ) {
      return;
    }

    const usbDriveStatus = await usbDrive.status();
    if (usbDriveStatus.status !== 'mounted') return;

    const usbDriveExportDirectory = join(
      usbDriveStatus.mountpoint,
      'ballot-images'
    );
    await mkdir(usbDriveExportDirectory, { recursive: true });
    await saveSheetImages({
      sheetId,
      ballotImagesPath: usbDriveExportDirectory,
      images,
    });
    await writeScanPageAnalyses(
      logger,
      scannedAt,
      analyses,
      usbDriveExportDirectory,
      sheetId
    );
  }

  async function onScannerEvent(event: ScannerEvent): Promise<void> {
    setStatusMessage(`Received event: ${event.event}`);

    switch (event.event) {
      case 'scanComplete': {
        if (state.status !== 'waitingForPaper') return;
        const { mode } = state;
        const scannedAt = DateTime.now();
        const processing: ScannerTaskState = { status: 'processing', mode };
        state = processing;
        try {
          await recordScannedSheet(event.images, scannedAt);
        } finally {
          if (getState() === processing) {
            state = {
              status: 'ejectPending',
              mode,
              at: scannedAt.plus({ milliseconds: DELAY_AFTER_ACCEPT_MS }),
            };
          }
        }
        return;
      }

      case 'error':
        if (connectedMode(state) === undefined) return;
        setStatusMessage(`Scanner error: ${event.code}`);
        state = { status: 'disconnected' };
        break;

      default:
        break;
    }
  }

  async function connect(mode: ScanningMode): Promise<void> {
    setStatusMessage('Resetting scanning');
    try {
      await disconnect();
      await scannerClient.connect(async (event) => {
        try {
          await onScannerEvent(event);
        } catch (error) {
          setStatusMessage(
            `Error during scanner event (${event.event}): ${extractErrorMessage(
              error
            )}`
          );
        }
      });

      if (mode === 'disabled') {
        await scannerClient.disableScanning();
        state = { status: 'disabled' };
        setStatusMessage('Scanning disabled');
        return;
      }

      state = { status: 'waitingForPaper', mode };
      await ejectPaper(mode);
      await scannerClient.enableScanning();
      if (getState().status === 'waitingForPaper') {
        setStatusMessage('Scanning enabled; waiting for paper');
      }
    } catch (error) {
      failAndCoolDown('Error while resetting scanning', error);
    }
  }

  async function ejectScannedSheet(mode: ActiveScanningMode): Promise<void> {
    try {
      // A rescan can complete before `ejectPaper` resolves, so be ready for it.
      state = { status: 'waitingForPaper', mode };
      const paperWasPresent = await ejectPaper(mode);
      await scannerClient.enableScanning();
      if (getState().status !== 'waitingForPaper') return;

      if (paperWasPresent) {
        setStatusMessage(EJECTED_MESSAGES[mode]);
      } else {
        const frontSensorCovered = await scannerClient.isFrontSensorCovered();
        if (getState().status !== 'waitingForPaper') return;
        if (frontSensorCovered) {
          // Reconnecting re-initializes the feeder so it pulls the paper back in.
          state = { status: 'disconnected' };
          setStatusMessage(
            'Paper detected at front but not rear; resetting to re-feed'
          );
        } else {
          setStatusMessage('No paper detected on sensors; waiting for paper');
        }
      }
    } catch (error) {
      failAndCoolDown('Error while ejecting paper', error);
    }
  }

  async function step(): Promise<void> {
    const { mode } = scannerTask.getState();
    const currentMode = connectedMode(state);
    if (
      currentMode !== undefined &&
      currentMode !== mode &&
      state.status !== 'processing'
    ) {
      state = { status: 'disconnected' };
    }

    switch (state.status) {
      case 'disconnected':
        await connect(mode);
        break;

      case 'coolingDown':
        if (DateTime.now() >= state.until) {
          await connect(mode);
        }
        break;

      case 'ejectPending':
        if (DateTime.now() >= state.at) {
          await ejectScannedSheet(state.mode);
        }
        break;

      case 'disabled':
      case 'waitingForPaper':
      case 'processing':
        break;

      default:
        throwIllegalValue(state, 'status');
    }
  }

  await runPeriodicTask({
    name: 'Scanner loop',
    task: scannerTask,
    intervalMs: LOOP_INTERVAL_MS,
    logger,
    step,
    onError: (error) =>
      setStatusMessage(`Scanner loop error: ${extractErrorMessage(error)}`),
    async onPause() {
      await disconnect();
      setStatusMessage('Paused; scanner disconnected');
    },
  });

  setStatusMessage('Scanner loop stopping');
  await disconnect();
  setStatusMessage('Scanner disconnected');
}
