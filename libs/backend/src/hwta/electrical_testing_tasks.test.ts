import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Card } from '@votingworks/auth';
import { mockBaseLogger } from '@votingworks/logging';
import { createMockUsbDrive } from '@votingworks/usb-drive/mocks';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CardReaderErrorTracker } from '../device_error_trackers.ts';
import {
  ELECTRICAL_TESTING_USB_DRIVE_FILE_NAME,
  runCardReadTask,
  runUsbDriveWriteTask,
} from './electrical_testing_tasks.ts';
import { TaskController } from './task_controller.ts';

const INTERVAL_MS = 1000;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

function mockCard(getCardStatus: Card['getCardStatus']): Card {
  return { getCardStatus } as unknown as Card;
}

test('runCardReadTask reports the card status', async () => {
  const task = TaskController.started<string>();
  const setStatusMessage = vi.fn();
  const getCardStatus = vi
    .fn<Card['getCardStatus']>()
    .mockResolvedValueOnce({ status: 'no_card' })
    .mockResolvedValueOnce({
      status: 'ready',
      cardDetails: { user: undefined, reason: 'unprogrammed_or_invalid_card' },
    })
    .mockRejectedValueOnce(new Error('card reader went away'));
  const promise = runCardReadTask({
    task,
    intervalMs: INTERVAL_MS,
    logger: mockBaseLogger({ fn: vi.fn }),
    setStatusMessage,
    card: mockCard(getCardStatus),
    cardReaderErrorTracker: new CardReaderErrorTracker(),
  });

  await vi.waitFor(() =>
    expect(setStatusMessage).toHaveBeenCalledWith('no_card')
  );
  await vi.advanceTimersByTimeAsync(INTERVAL_MS);
  await vi.waitFor(() =>
    expect(setStatusMessage).toHaveBeenCalledWith('Success')
  );
  await vi.advanceTimersByTimeAsync(INTERVAL_MS);
  await vi.waitFor(() =>
    expect(setStatusMessage).toHaveBeenCalledWith(
      'Error: card reader went away'
    )
  );

  task.stop('done');
  await promise;
});

test('runUsbDriveWriteTask appends to a file on the USB drive', async () => {
  const task = TaskController.started<string>();
  const setStatusMessage = vi.fn();
  const mockUsbDrive = createMockUsbDrive();
  mockUsbDrive.removeUsbDrive();
  const promise = runUsbDriveWriteTask({
    task,
    intervalMs: INTERVAL_MS,
    logger: mockBaseLogger({ fn: vi.fn }),
    setStatusMessage,
    usbDrive: mockUsbDrive.usbDrive,
  });

  await vi.waitFor(() =>
    expect(setStatusMessage).toHaveBeenCalledWith(
      'Error: USB drive not mounted'
    )
  );

  mockUsbDrive.insertUsbDrive({});
  await vi.advanceTimersByTimeAsync(INTERVAL_MS);
  await vi.waitFor(() =>
    expect(setStatusMessage).toHaveBeenCalledWith('Success')
  );

  const status = await mockUsbDrive.usbDrive.status();
  if (status.status !== 'mounted') throw new Error('expected mounted');
  const contents = await readFile(
    join(status.mountpoint, ELECTRICAL_TESTING_USB_DRIVE_FILE_NAME),
    'utf8'
  );
  expect(contents).toMatch(/^\d{4}-\d{2}-\d{2}T.*\n$/);

  task.stop('done');
  await promise;
});

test('runUsbDriveWriteTask reports write errors', async () => {
  const task = TaskController.started<string>();
  const setStatusMessage = vi.fn();
  const mockUsbDrive = createMockUsbDrive();
  mockUsbDrive.insertUsbDrive({});
  const status = await mockUsbDrive.usbDrive.status();
  if (status.status !== 'mounted') throw new Error('expected mounted');
  await rm(status.mountpoint, { recursive: true });

  const promise = runUsbDriveWriteTask({
    task,
    intervalMs: INTERVAL_MS,
    logger: mockBaseLogger({ fn: vi.fn }),
    setStatusMessage,
    usbDrive: mockUsbDrive.usbDrive,
  });

  await vi.waitFor(() =>
    expect(setStatusMessage).toHaveBeenCalledWith(
      expect.stringContaining('Error: ENOENT')
    )
  );

  task.stop('done');
  await promise;
});
