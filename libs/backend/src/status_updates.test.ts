import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { deferred } from '@votingworks/basics';
import {
  createStatusUpdates,
  polledStatus,
  pushedStatus,
  STATUS_POLL_INTERVAL_MS,
  STATUS_UPDATE_TIMEOUT_MS,
} from './status_updates.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

interface Scanner {
  readonly state: string;
}

function createPushedSource(initial: Scanner) {
  let value = initial;
  const listeners: Array<() => void> = [];
  const read = vi.fn((): Promise<Scanner> => Promise.resolve(value));
  return {
    read,
    sources: {
      scanner: pushedStatus(
        () => read(),
        (listener) => {
          listeners.push(listener);
        }
      ),
    },
    set(next: Scanner) {
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

const noPaper: Scanner = { state: 'waiting_for_ballot' };
const scanning: Scanner = { state: 'scanning' };

test('returns the current statuses immediately without or with a stale revision', async () => {
  const updates = createStatusUpdates(createPushedSource(noPaper).sources);

  const first = await updates.next(undefined);
  expect(first.statuses).toEqual({ scanner: noPaper });
  expect(await updates.next(first.revision - 1)).toEqual(first);
});

test('waits for the statuses to change', async () => {
  const source = createPushedSource(noPaper);
  const updates = createStatusUpdates(source.sources);
  const { revision } = await updates.next(undefined);

  const resolved = vi.fn();
  const pending = updates.next(revision).then(resolved);
  await vi.advanceTimersByTimeAsync(0);
  expect(resolved).not.toHaveBeenCalled();

  source.set({ ...noPaper });
  await vi.advanceTimersByTimeAsync(0);
  expect(resolved).not.toHaveBeenCalled();

  source.set(scanning);
  await pending;
  expect(resolved).toHaveBeenCalledWith({
    revision: revision + 1,
    statuses: { scanner: scanning },
  });
});

test('gives up after the timeout', async () => {
  const updates = createStatusUpdates(createPushedSource(noPaper).sources);
  const { revision } = await updates.next(undefined);

  const pending = updates.next(revision);
  await vi.advanceTimersByTimeAsync(STATUS_UPDATE_TIMEOUT_MS);
  expect(await pending).toEqual({ revision, statuses: { scanner: noPaper } });
});

test('rereads on timeout to pick up changes made without a notification', async () => {
  let scanner = noPaper;
  const updates = createStatusUpdates({
    scanner: pushedStatus(
      () => scanner,
      () => {}
    ),
  });
  const { revision } = await updates.next(undefined);

  const resolved = vi.fn();
  const pending = updates.next(revision).then(resolved);
  await vi.advanceTimersByTimeAsync(0);
  scanner = scanning;
  await vi.advanceTimersByTimeAsync(STATUS_UPDATE_TIMEOUT_MS - 1);
  expect(resolved).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(1);
  await pending;
  expect(resolved).toHaveBeenCalledWith({
    revision: revision + 1,
    statuses: { scanner: scanning },
  });
});

test('re-reads polled statuses while a client waits', async () => {
  const source = createPushedSource(noPaper);
  let auth = 'logged_out';
  const readAuth = vi.fn(() => auth);
  const updates = createStatusUpdates({
    ...source.sources,
    auth: polledStatus(readAuth),
  });
  const { revision } = await updates.next(undefined);

  const resolved = vi.fn();
  const pending = updates.next(revision).then(resolved);
  await vi.advanceTimersByTimeAsync(STATUS_POLL_INTERVAL_MS);
  expect(resolved).not.toHaveBeenCalled();

  auth = 'logged_in';
  await vi.advanceTimersByTimeAsync(STATUS_POLL_INTERVAL_MS);
  await pending;
  expect(resolved).toHaveBeenCalledWith({
    revision: revision + 1,
    statuses: { scanner: noPaper, auth: 'logged_in' },
  });

  readAuth.mockClear();
  await vi.advanceTimersByTimeAsync(STATUS_POLL_INTERVAL_MS * 10);
  expect(readAuth).not.toHaveBeenCalled();
});

test('recovers from a failed read', async () => {
  const source = createPushedSource(noPaper);
  source.read.mockRejectedValueOnce(new Error('disk I/O error'));
  const updates = createStatusUpdates(source.sources);

  await expect(updates.next(undefined)).rejects.toThrow('disk I/O error');
  expect((await updates.next(undefined)).statuses).toEqual({
    scanner: noPaper,
  });
});

test('shares one read among concurrent waiters', async () => {
  const source = createPushedSource(noPaper);
  const updates = createStatusUpdates(source.sources);
  const { revision } = await updates.next(undefined);

  const waiters = [updates.next(revision), updates.next(revision)];
  await vi.advanceTimersByTimeAsync(0);
  source.read.mockClear();
  source.set(scanning);
  const [a, b] = await Promise.all(waiters);
  expect(a).toEqual({
    revision: revision + 1,
    statuses: { scanner: scanning },
  });
  expect(b).toEqual(a);
  expect(source.read).toHaveBeenCalledTimes(1);
});

test('shares a newer in-flight read with a waiter whose read finished', async () => {
  const source = createPushedSource(noPaper);
  const firstRead = deferred<Scanner>();
  source.read.mockReturnValueOnce(firstRead.promise);
  const updates = createStatusUpdates(source.sources);

  const first = updates.next(1);
  source.set({ ...noPaper });
  const second = updates.next(undefined);
  firstRead.resolve(noPaper);
  expect(await second).toEqual({ revision: 1, statuses: { scanner: noPaper } });
  expect(source.read).toHaveBeenCalledTimes(2);

  source.set(scanning);
  expect(await first).toEqual({
    revision: 2,
    statuses: { scanner: scanning },
  });
  expect(source.read).toHaveBeenCalledTimes(3);
});

test('does not miss a change made while a read is in flight', async () => {
  const source = createPushedSource(noPaper);
  const firstRead = deferred<Scanner>();
  source.read.mockReturnValueOnce(firstRead.promise);
  const updates = createStatusUpdates(source.sources);

  const pending = updates.next(1);
  source.set(scanning);
  firstRead.resolve(noPaper);
  expect(await pending).toEqual({
    revision: 2,
    statuses: { scanner: scanning },
  });
});
