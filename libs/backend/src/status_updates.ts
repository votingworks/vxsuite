import { deepEqual, deferred, timeout } from '@votingworks/basics';

/** Bounds how long a client holds a request open waiting for a change. */
export const STATUS_UPDATE_TIMEOUT_MS = 30_000;

/** How often polled statuses are re-read while a client is waiting. */
export const STATUS_POLL_INTERVAL_MS = 100;

/** A snapshot of the statuses bundled into one long-poll endpoint. */
export interface StatusUpdate<Statuses> {
  readonly revision: number;
  readonly statuses: Statuses;
}

/** Answers long-polls for changes to a set of statuses. */
export interface StatusUpdates<Statuses> {
  /** Resolves once the revision differs from `since`, or at the timeout. */
  next(since?: number): Promise<StatusUpdate<Statuses>>;
}

/** One status bundled into a {@link createStatusUpdates} long-poll. */
export interface StatusSource<T> {
  read(): T | Promise<T>;
  /** Absent for polled sources, which are re-read while a client waits. */
  subscribe?(listener: () => void): void;
}

/** A status that announces its own changes. */
export function pushedStatus<T>(
  read: () => T | Promise<T>,
  subscribe: (listener: () => void) => void
): StatusSource<T> {
  return { read, subscribe };
}

/** A status with no change notifications, re-read while a client waits. */
export function polledStatus<T>(read: () => T | Promise<T>): StatusSource<T> {
  return { read };
}

type StatusSources = Record<string, StatusSource<unknown>>;

/** The statuses that a record of {@link StatusSource}s reads. */
export type StatusesOf<Sources extends StatusSources> = {
  readonly [K in keyof Sources]: Sources[K] extends StatusSource<infer T>
    ? T
    : never;
};

interface InFlightRead<Statuses> {
  readonly changes: number;
  readonly update: Promise<StatusUpdate<Statuses>>;
}

/**
 * Serves long-polls for a record of statuses, re-reading them whenever a
 * pushed source changes or, while a client waits, a polled source may have.
 * Expose `next` as a `getStatusUpdate({ since })` endpoint.
 */
export function createStatusUpdates<Sources extends StatusSources>(
  sources: Sources
): StatusUpdates<StatusesOf<Sources>> {
  type Statuses = StatusesOf<Sources>;
  const entries = Object.entries(sources);
  const hasPolledSources = entries.some(([, source]) => !source.subscribe);
  let current: StatusUpdate<Statuses> | undefined;
  let changes = 0;
  let inFlight: InFlightRead<Statuses> | undefined;
  let previousRead: Promise<void> = Promise.resolve();
  let changed = deferred<void>();
  let waiters = 0;
  let pollTimer: ReturnType<typeof setInterval> | undefined;

  function notifyChanged(): void {
    changes += 1;
    changed.resolve();
    changed = deferred();
  }
  for (const [, source] of entries) source.subscribe?.(notifyChanged);

  async function getStatuses(): Promise<Statuses> {
    const values = await Promise.all(
      entries.map(async ([key, source]) => [key, await source.read()] as const)
    );
    return Object.fromEntries(values) as Statuses;
  }

  async function readStatuses(): Promise<StatusUpdate<Statuses>> {
    const statuses = await getStatuses();
    if (!current || !deepEqual(statuses, current.statuses)) {
      current = { revision: (current?.revision ?? 0) + 1, statuses };
    }
    return current;
  }

  function read(): Promise<StatusUpdate<Statuses>> {
    if (inFlight?.changes === changes) return inFlight.update;
    const update = previousRead.then(readStatuses);
    const entry: InFlightRead<Statuses> = { changes, update };
    function clearInFlight() {
      if (inFlight === entry) inFlight = undefined;
    }
    previousRead = update.then(clearInFlight, clearInFlight);
    inFlight = entry;
    return update;
  }

  async function waitForChange(remainingMs: number) {
    waiters += 1;
    if (hasPolledSources && !pollTimer) {
      pollTimer = setInterval(notifyChanged, STATUS_POLL_INTERVAL_MS);
    }
    try {
      return await timeout(remainingMs, changed.promise);
    } finally {
      waiters -= 1;
      if (waiters === 0) {
        clearInterval(pollTimer);
        pollTimer = undefined;
      }
    }
  }

  return {
    async next(since) {
      const deadline = Date.now() + STATUS_UPDATE_TIMEOUT_MS;
      for (;;) {
        const seenChanges = changes;
        const update = await read();
        const remainingMs = deadline - Date.now();
        if (update.revision !== since || remainingMs <= 0) return update;
        if (changes === seenChanges) {
          const result = await waitForChange(remainingMs);
          if (result.type === 'timeout') return read();
        }
      }
    },
  };
}
