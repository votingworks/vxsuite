import { extractErrorMessage } from '@votingworks/basics';
import { LogEventId } from '@votingworks/logging';

import {
  runCardReadTask,
  runPeriodicTask,
  runUsbDriveWriteTask,
  TaskController,
} from '@votingworks/backend/hwta';
import { cleanupCachedBrowser } from '@votingworks/printing';
import { PORT } from '../globals.ts';
import { buildApp } from './app.ts';
import { runPrinterTestTask } from './background.ts';
import type { ServerContext } from './context.ts';
import { isBarcodeDeviceConnected } from './devices.ts';

const CARD_READ_AND_USB_DRIVE_WRITE_INTERVAL_MS = 10_000;
const BARCODE_READER_CHECK_INTERVAL_MS = 10_000;

export function startElectricalTestingServer(context: ServerContext): void {
  const {
    barcodeClient,
    barcodeReaderErrorTracker,
    card,
    cardReaderErrorTracker,
    logger,
    usbDrive,
    workspace,
  } = context;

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
  void runPrinterTestTask(context);
  void runPeriodicTask({
    name: 'Barcode reader check loop',
    task: TaskController.started<string>(),
    intervalMs: BARCODE_READER_CHECK_INTERVAL_MS,
    logger,
    step: () =>
      barcodeReaderErrorTracker.update({
        connected: isBarcodeDeviceConnected(),
      }),
    onError: (error) =>
      logger.log(LogEventId.UnknownError, 'system', {
        disposition: 'failure',
        message: 'Barcode reader check failed',
        error: extractErrorMessage(error),
      }),
  });

  const app = buildApp(context);

  const server = app.listen(PORT, () => {
    logger.log(LogEventId.ApplicationStartup, 'system', {
      disposition: 'success',
      message: `VxMark electrical testing backend running at http://localhost:${PORT}`,
    });
  });

  async function cleanup(): Promise<void> {
    logger.log(LogEventId.ApplicationStartup, 'system', {
      message: 'Shutting down VxMark electrical testing backend',
    });
    if (barcodeClient) {
      await barcodeClient.shutDown();
    }
    await cleanupCachedBrowser();
    server.close();
  }

  process.on('SIGINT', () => {
    void cleanup().then(() => process.exit(0));
  });

  process.on('SIGTERM', () => {
    void cleanup().then(() => process.exit(0));
  });
}
