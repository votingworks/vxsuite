import {
  type QueryKey,
  type UseQueryResult,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { deepEqual } from '@votingworks/basics';
import { useCallback } from 'react';
import { useStatusUpdates } from './use_status_updates.js';

interface StatusUpdate<Statuses> {
  readonly revision: number;
  readonly statuses: Statuses;
}

/** The part of a Grout client that serves a bundled status long-poll. */
export interface StatusUpdateClient<Statuses extends object = object> {
  getStatusUpdate(input: { since?: number }): Promise<StatusUpdate<Statuses>>;
}

type StatusesOf<Client extends StatusUpdateClient> = Awaited<
  ReturnType<Client['getStatusUpdate']>
>['statuses'];

type GettersOf<Client, T> = {
  [M in keyof Client]: Client[M] extends () => Promise<T> ? M : never;
}[keyof Client];

/** A query for one bundled status, kept current by the status long-poll. */
export interface StatusQuery<T> {
  queryKey(): QueryKey;
  useQuery(): UseQueryResult<T>;
}

function keepIfDeepEqual<T>(oldData: T | undefined, newData: T): T {
  return oldData !== undefined && deepEqual(oldData, newData)
    ? oldData
    : newData;
}

/**
 * Builds queries for the statuses bundled into a backend `getStatusUpdate`
 * long-poll. Each query fetches from its own endpoint when invalidated or
 * first read, and `useStatusUpdates`, mounted once at the app root, pushes
 * every later change into it.
 */
export function createStatusQueries<Client extends StatusUpdateClient>(
  useApiClient: () => Client
): {
  query<
    K extends keyof StatusesOf<Client> & string,
    M extends GettersOf<Client, StatusesOf<Client>[K]> & string,
  >(
    key: K,
    getter: M
  ): StatusQuery<StatusesOf<Client>[K]>;
  useStatusUpdates(): void;
} {
  type Statuses = StatusesOf<Client>;
  const queryKeys = new Map<keyof Statuses, QueryKey>();

  return {
    query(key, getter) {
      const queryKey: QueryKey = [getter];
      queryKeys.set(key, queryKey);
      return {
        queryKey: () => queryKey,
        useQuery() {
          const apiClient = useApiClient();
          return useQuery(
            queryKey,
            () => (apiClient[getter] as () => Promise<Statuses[typeof key]>)(),
            { structuralSharing: keepIfDeepEqual }
          );
        },
      };
    },

    useStatusUpdates() {
      const apiClient = useApiClient();
      const queryClient = useQueryClient();
      const getStatusUpdate = useCallback(
        (input: { since?: number }) => apiClient.getStatusUpdate(input),
        [apiClient]
      );
      const onUpdate = useCallback(
        (update: StatusUpdate<Statuses>) => {
          for (const [key, queryKey] of queryKeys) {
            const status = update.statuses[key];
            if (!deepEqual(queryClient.getQueryData(queryKey), status)) {
              queryClient.setQueryData(queryKey, status);
            }
          }
        },
        [queryClient]
      );
      useStatusUpdates({ getStatusUpdate, onUpdate });
    },
  };
}
