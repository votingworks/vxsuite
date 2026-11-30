import { deepEqual, deferred } from '@votingworks/basics';

/** A test double for a backend `getStatusUpdate` long-poll. */
export interface MockStatusUpdates<Statuses extends object> {
  /** Resolves once the status has been set. */
  get<K extends keyof Statuses>(key: K): Promise<Statuses[K]>;
  set<K extends keyof Statuses>(key: K, status: Statuses[K]): void;
  getStatusUpdate(input: {
    since?: number;
  }): Promise<{ revision: number; statuses: Partial<Statuses> }>;
}

/**
 * Holds a request pending while its `since` is the current revision or no
 * status has been set yet.
 */
export function createMockStatusUpdates<Statuses extends object>(
  initial: Partial<Statuses> = {}
): MockStatusUpdates<Statuses> {
  let current: { revision: number; statuses: Partial<Statuses> } = {
    revision: 0,
    statuses: initial,
  };
  let changed = deferred<void>();

  return {
    async get(key) {
      while (!(key in current.statuses)) await changed.promise;
      return current.statuses[key] as Statuses[typeof key];
    },

    set(key, status) {
      if (key in current.statuses && deepEqual(status, current.statuses[key])) {
        return;
      }
      current = {
        revision: current.revision + 1,
        statuses: { ...current.statuses, [key]: status },
      };
      changed.resolve();
      changed = deferred();
    },

    async getStatusUpdate({ since }) {
      while (
        Object.keys(current.statuses).length === 0 ||
        since === current.revision
      ) {
        await changed.promise;
      }
      return current;
    },
  };
}
