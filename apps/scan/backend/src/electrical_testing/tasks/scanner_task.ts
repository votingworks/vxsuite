import {
  findTimingMarkGrid,
  saveSheetImages,
} from '@votingworks/ballot-interpreter';
import { runPeriodicTask } from '@votingworks/backend/hwta';
import { extractErrorMessage, throwIllegalValue } from '@votingworks/basics';
import { LogEventId } from '@votingworks/logging';
import type { ScannerEvent } from '@votingworks/pdi-scanner';
import { mapSheet, type SheetOf } from '@votingworks/types';
import { DateTime } from 'luxon';
import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BooleanEnvironmentVariableName,
  isFeatureFlagEnabled,
} from '@votingworks/utils';
import {
  analyzeScannedPage,
  type ScannedPageAnalysis,
  writeScanPageAnalyses,
} from '../analysis/scan.ts';
import type { ScanningMode, ServerContext } from '../context.ts';

export const LOOP_INTERVAL_MS = 100;
export const DELAY_AFTER_ACCEPT_MS = 2_500;
export const DELAY_AFTER_SCANNER_ERROR_MS = 5_000;

export async function runScannerTask({
  usbDrive,
  scannerTask,
  logger,
  scannerClient,
  workspace,
}: ServerContext): Promise<void> {
  let lastScanTime: DateTime | undefined;
  let lastScannerErrorTime: DateTime | undefined;
  let lastMode: ScanningMode | undefined;
  let shouldResetScanning = true;
  let isProcessingScannerEvent = false;

  async function onScannerEvent(scannerEvent: ScannerEvent) {
    isProcessingScannerEvent = true;
    try {
      await onScannerEventInner(scannerEvent);
    } finally {
      isProcessingScannerEvent = false;
    }
  }

  async function onScannerEventInner(scannerEvent: ScannerEvent) {
    workspace.store.setElectricalTestingStatusMessage(
      'scanner',
      `Received event: ${scannerEvent.event}`
    );

    if (scannerEvent.event === 'scanComplete') {
      const { session } = scannerTask.getState();
      lastScanTime = DateTime.now();

      const [front, back] = scannerEvent.images;
      workspace.store.setElectricalTestingStatusMessage(
        'scanner',
        `Scanned sheet: front=${front.width}×${front.height}, back=${back.width}×${back.height}`
      );

      const sheetId = `electrical-testing-${lastScanTime
        .toISO()
        .replaceAll(':', '-')}`;
      const savedImagePaths = await saveSheetImages({
        sheetId,
        ballotImagesPath: workspace.ballotImagesPath,
        images: scannerEvent.images,
      });

      let analyses: SheetOf<ScannedPageAnalysis> | undefined;
      try {
        analyses = await mapSheet([front, back], async (image) =>
          analyzeScannedPage(await findTimingMarkGrid(image))
        );
      } catch (error) {
        // Analysis can fail (e.g. MissingTimingMarks), and we still want to
        // store the images in the session so they show up in the frontend.
        workspace.store.setElectricalTestingStatusMessage(
          'scanner',
          `Failed to detect timing mark grid: ${extractErrorMessage(error)}`
        );
      }

      const droppedSheet = session.addSheetAnalysis(
        mapSheet(savedImagePaths, (path, _side, index) => ({
          path,
          analysis: analyses?.[index],
        }))
      );

      if (droppedSheet) {
        for (const { path } of droppedSheet) {
          // Delete from disk, too, to avoid running out of disk space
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
      }

      if (
        analyses &&
        isFeatureFlagEnabled(
          BooleanEnvironmentVariableName.ENABLE_HARDWARE_TEST_APP_INTERNAL_FUNCTIONS
        )
      ) {
        const usbDriveStatus = await usbDrive.status();
        if (usbDriveStatus.status === 'mounted') {
          const usbDriveExportDirectory = join(
            usbDriveStatus.mountpoint,
            'ballot-images'
          );
          await mkdir(usbDriveExportDirectory, { recursive: true });

          await saveSheetImages({
            sheetId,
            ballotImagesPath: usbDriveExportDirectory,
            images: scannerEvent.images,
          });
          await writeScanPageAnalyses(
            logger,
            lastScanTime,
            analyses,
            usbDriveExportDirectory,
            sheetId
          );
        }
      }
    }

    if (scannerEvent.event === 'error') {
      lastScanTime = undefined;
      shouldResetScanning = true;
      workspace.store.setElectricalTestingStatusMessage(
        'scanner',
        `Scanner error: ${scannerEvent.code}`
      );
    }
  }

  async function ejectPaper(): Promise<boolean> {
    const { mode } = scannerTask.getState();
    switch (mode) {
      case 'shoe-shine': {
        const ejected = await scannerClient.ejectAndRescanPaperIfPresent();
        await scannerClient.enableScanning();
        return ejected;
      }
      case 'manual-front': {
        const ejected = await scannerClient.ejectPaper('toFront');
        await scannerClient.enableScanning();
        return ejected;
      }
      case 'manual-rear': {
        const ejected = await scannerClient.ejectPaper('toRear');
        await scannerClient.enableScanning();
        return ejected;
      }
      case 'disabled':
        await scannerClient.disableScanning();
        return false;
      default:
        throwIllegalValue(mode);
    }
  }

  await runPeriodicTask({
    name: 'Scanner loop',
    task: scannerTask,
    intervalMs: LOOP_INTERVAL_MS,
    logger,
    async step() {
      const { mode } = scannerTask.getState();

      if (mode !== lastMode) {
        lastMode = mode;
        shouldResetScanning = true;
      }

      const scannerErrorCoolDownComplete =
        !lastScannerErrorTime ||
        DateTime.now().diff(lastScannerErrorTime).as('milliseconds') >
          DELAY_AFTER_SCANNER_ERROR_MS;

      if (shouldResetScanning && scannerErrorCoolDownComplete) {
        workspace.store.setElectricalTestingStatusMessage(
          'scanner',
          'Resetting scanning'
        );

        try {
          if (scannerClient.isConnected()) {
            await scannerClient.disconnect();
          }
          await scannerClient.connect(async (event) => {
            try {
              await onScannerEvent(event);
            } catch (error) {
              workspace.store.setElectricalTestingStatusMessage(
                'scanner',
                `Error during scanner event (${
                  event.event
                }): ${extractErrorMessage(error)}`
              );
            }
          });
          await ejectPaper();

          if (mode === 'disabled') {
            workspace.store.setElectricalTestingStatusMessage(
              'scanner',
              'Scanning disabled'
            );
          } else {
            workspace.store.setElectricalTestingStatusMessage(
              'scanner',
              'Scanning enabled; waiting for paper'
            );
          }
          shouldResetScanning = false;
          lastScannerErrorTime = undefined;
        } catch (error) {
          workspace.store.setElectricalTestingStatusMessage(
            'scanner',
            `Error while resetting scanning: ${extractErrorMessage(error)}`
          );
          lastScannerErrorTime = DateTime.now();
        }
      }

      if (
        lastScanTime &&
        !isProcessingScannerEvent &&
        DateTime.now().diff(lastScanTime).as('milliseconds') >
          DELAY_AFTER_ACCEPT_MS
      ) {
        if (mode !== 'disabled') {
          try {
            const paperWasPresent = await ejectPaper();

            if (!paperWasPresent) {
              const frontSensorCovered =
                await scannerClient.isFrontSensorCovered();
              if (frontSensorCovered) {
                // Paper is at the front but not the rear — a
                // disconnect/reconnect cycle will re-initialize the feeder
                // so it detects and pulls the paper back through.
                workspace.store.setElectricalTestingStatusMessage(
                  'scanner',
                  'Paper detected at front but not rear; resetting to re-feed'
                );
                shouldResetScanning = true;
              } else {
                workspace.store.setElectricalTestingStatusMessage(
                  'scanner',
                  'No paper detected on sensors; waiting for paper'
                );
              }
            } else {
              switch (mode) {
                case 'shoe-shine':
                  workspace.store.setElectricalTestingStatusMessage(
                    'scanner',
                    'Ejected document to re-scan'
                  );
                  break;

                case 'manual-front':
                  workspace.store.setElectricalTestingStatusMessage(
                    'scanner',
                    'Ejected document to front'
                  );
                  break;

                case 'manual-rear':
                  workspace.store.setElectricalTestingStatusMessage(
                    'scanner',
                    'Ejected document to rear'
                  );
                  break;

                default:
                  throwIllegalValue(mode);
              }
            }
          } catch (error) {
            workspace.store.setElectricalTestingStatusMessage(
              'scanner',
              `Error while ejecting paper: ${extractErrorMessage(error)}`
            );
            shouldResetScanning = true;
            lastScannerErrorTime = DateTime.now();
          }
        }

        lastScanTime = undefined;
      }
    },
    onError: (error) =>
      workspace.store.setElectricalTestingStatusMessage(
        'scanner',
        `Scanner loop error: ${extractErrorMessage(error)}`
      ),
  });

  workspace.store.setElectricalTestingStatusMessage(
    'scanner',
    'Scanner loop stopping'
  );

  if (scannerClient.isConnected()) {
    await scannerClient.disconnect();
  }

  workspace.store.setElectricalTestingStatusMessage(
    'scanner',
    'Scanner disconnected'
  );
}
