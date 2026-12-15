import { LogEventId } from '@votingworks/logging';

import { execFile } from '@votingworks/backend';
import {
  runCardReadTask,
  runUsbDriveWriteTask,
} from '@votingworks/backend/hwta';
import { PORT } from '../globals.ts';
import { buildApp } from './app.ts';
import { runPrintAndScanTask } from './background.ts';
import type { ServerContext } from './context.ts';

const CARD_READ_AND_USB_DRIVE_WRITE_INTERVAL_MS = 5_000;

export function startElectricalTestingServer(context: ServerContext): void {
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
  setTimeout(() => runPrintAndScanTask(context));

  const app = buildApp(context);

  app.listen(PORT, async () => {
    await execFile('amixer', ['sset', 'Master', `40%`, 'unmute']);
    logger.log(LogEventId.ApplicationStartup, 'system', {
      disposition: 'success',
      message: `VxMarkScan electrical testing backend running at http://localhost:${PORT}`,
    });
  });
}
