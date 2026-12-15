import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Card } from '@votingworks/auth';
import { extractErrorMessage } from '@votingworks/basics';
import type { BaseLogger } from '@votingworks/logging';
import type { UsbDrive } from '@votingworks/usb-drive';
import type { CardReaderErrorTracker } from '../device_error_trackers.ts';
import { runPeriodicTask } from './periodic_task.ts';
import type { TaskController } from './task_controller.ts';

/** File that electrical testing appends timestamps to on the USB drive. */
export const ELECTRICAL_TESTING_USB_DRIVE_FILE_NAME = 'electrical-testing.txt';

/** Formats an error from an electrical testing task as a status message. */
export function electricalTestingErrorMessage(error: unknown): string {
  return `Error: ${extractErrorMessage(error)}`;
}

/** Options shared by the electrical testing device tasks. */
export interface ElectricalTestingTaskOptions<State, Product> {
  readonly task: TaskController<State, Product>;
  readonly intervalMs: number;
  readonly logger: BaseLogger;
  readonly setStatusMessage: (message: string) => void;
}

/** Periodically reads the card reader status while `task` is running. */
export function runCardReadTask<State, Product>({
  card,
  cardReaderErrorTracker,
  setStatusMessage,
  ...options
}: ElectricalTestingTaskOptions<State, Product> & {
  readonly card: Card;
  readonly cardReaderErrorTracker: CardReaderErrorTracker;
}): Promise<void> {
  return runPeriodicTask({
    ...options,
    name: 'Card read loop',
    async step() {
      const cardStatus = await card.getCardStatus();
      cardReaderErrorTracker.update(cardStatus);
      setStatusMessage(
        cardStatus.status === 'ready' ? 'Success' : cardStatus.status
      );
    },
    onError(error) {
      cardReaderErrorTracker.update({ status: 'no_card_reader' });
      setStatusMessage(electricalTestingErrorMessage(error));
    },
  });
}

/** Periodically appends a timestamp to a file on the USB drive while `task` is running. */
export function runUsbDriveWriteTask<State, Product>({
  usbDrive,
  setStatusMessage,
  ...options
}: ElectricalTestingTaskOptions<State, Product> & {
  readonly usbDrive: UsbDrive;
}): Promise<void> {
  return runPeriodicTask({
    ...options,
    name: 'USB drive write loop',
    async step() {
      const usbDriveStatus = await usbDrive.status();
      if (usbDriveStatus.status !== 'mounted') {
        setStatusMessage('Error: USB drive not mounted');
        return;
      }
      await appendFile(
        join(usbDriveStatus.mountpoint, ELECTRICAL_TESTING_USB_DRIVE_FILE_NAME),
        `${new Date().toISOString()}\n`
      );
      setStatusMessage('Success');
    },
    onError: (error) => setStatusMessage(electricalTestingErrorMessage(error)),
  });
}
