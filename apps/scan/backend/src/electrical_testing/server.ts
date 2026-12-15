import { LogEventId, type Logger } from '@votingworks/logging';

import { startCpuMetricsLogging } from '@votingworks/backend';
import {
  runCardReadTask,
  runUsbDriveWriteTask,
} from '@votingworks/backend/hwta';
import { PORT } from '../globals.ts';
import { buildApp } from './app.ts';
import { runPrinterTask } from './tasks/printer_task.ts';
import { runScannerTask } from './tasks/scanner_task.ts';
import type { ServerContext } from './context.ts';
import { type AudioPlayer, newAudioPlayer } from '../audio/audio.ts';

const CARD_READ_AND_USB_DRIVE_WRITE_INTERVAL_MS = 5_000;

export async function startElectricalTestingServer(
  context: ServerContext
): Promise<void> {
  const { card, cardReaderErrorTracker, logger, usbDrive, workspace } = context;

  void runCardReadTask({
    card,
    cardReaderErrorTracker,
    logger,
    task: context.cardTask,
    intervalMs: CARD_READ_AND_USB_DRIVE_WRITE_INTERVAL_MS,
    setStatusMessage: (message) =>
      workspace.store.setElectricalTestingStatusMessage('card', message),
  });
  void runUsbDriveWriteTask({
    usbDrive,
    logger,
    task: context.usbDriveTask,
    intervalMs: CARD_READ_AND_USB_DRIVE_WRITE_INTERVAL_MS,
    setStatusMessage: (message) =>
      workspace.store.setElectricalTestingStatusMessage('usbDrive', message),
  });
  void runPrinterTask(context);
  void runScannerTask(context);

  const audioPlayer = await configureAudio(logger).catch((error) => {
    logger.log(LogEventId.UnknownError, 'system', {
      disposition: 'failure',
      message: 'Audio configuration failed',
      error,
    });

    return undefined;
  });

  const app = buildApp({
    ...context,
    audioPlayer,
  });

  // Start periodic CPU metrics logging
  startCpuMetricsLogging(logger);

  app.listen(PORT, () => {
    logger.log(LogEventId.ApplicationStartup, 'system', {
      disposition: 'success',
      message: `VxScan electrical testing backend running at http://localhost:${PORT}`,
    });
  });
}

async function configureAudio(logger: Logger): Promise<AudioPlayer> {
  const audioPlayer = await newAudioPlayer({
    logger,
    // Enables the ability to toggle back and forth between headphone and
    // speaker output
    screenReaderEnabled: true,
  });

  return audioPlayer;
}
