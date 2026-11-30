import { expect, test } from 'vitest';
import { createMockStatusUpdates } from './mock_status_updates.js';

interface Statuses {
  readonly auth: string;
  readonly usbDrive: string;
}

test('holds requests until a status is set', async () => {
  const statusUpdates = createMockStatusUpdates<Statuses>();
  const auth = statusUpdates.get('auth');
  const update = statusUpdates.getStatusUpdate({});

  statusUpdates.set('usbDrive', 'mounted');
  expect(await update).toEqual({
    revision: 1,
    statuses: { usbDrive: 'mounted' },
  });

  statusUpdates.set('auth', 'logged_out');
  expect(await auth).toEqual('logged_out');
});

test('only bumps the revision when a status changes', async () => {
  const statusUpdates = createMockStatusUpdates<Statuses>({
    auth: 'logged_out',
  });
  const pending = statusUpdates.getStatusUpdate({ since: 0 });
  statusUpdates.set('auth', 'logged_out');
  statusUpdates.set('auth', 'logged_in');
  expect(await pending).toEqual({
    revision: 1,
    statuses: { auth: 'logged_in' },
  });
});
