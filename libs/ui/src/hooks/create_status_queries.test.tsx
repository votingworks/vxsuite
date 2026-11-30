import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { createStatusQueries } from './create_status_queries.js';
import { createMockStatusUpdates } from './mock_status_updates.js';

interface Statuses {
  readonly scanner: { readonly state: string };
  readonly auth: { readonly status: string };
  readonly printer: { readonly state: string };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

function setUp() {
  const statusUpdates = createMockStatusUpdates<Statuses>({
    scanner: { state: 'waiting_for_ballot' },
    auth: { status: 'logged_out' },
    printer: { state: 'idle' },
  });
  const apiClient = {
    getStatusUpdate: vi.fn(statusUpdates.getStatusUpdate),
    getScannerStatus: vi.fn(() => statusUpdates.get('scanner')),
    getAuthStatus: vi.fn(() => statusUpdates.get('auth')),
  } as const;
  const statusQueries = createStatusQueries(() => apiClient);
  const getScannerStatus = statusQueries.query('scanner', 'getScannerStatus');
  const getAuthStatus = statusQueries.query('auth', 'getAuthStatus');
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });

  const authRenders = vi.fn();
  function Statuses(): JSX.Element {
    statusQueries.useStatusUpdates();
    const scanner = getScannerStatus.useQuery().data;
    const auth = getAuthStatus.useQuery().data;
    React.useEffect(() => authRenders(auth), [auth]);
    return (
      <div>
        {scanner?.state} {auth?.status}
      </div>
    );
  }

  render(
    <QueryClientProvider client={queryClient}>
      <Statuses />
    </QueryClientProvider>
  );

  return {
    apiClient,
    statusUpdates,
    queryClient,
    getAuthStatus,
    authRenders,
  };
}

test('pushes each status change into its query', async () => {
  const { statusUpdates } = setUp();
  await screen.findByText('waiting_for_ballot logged_out');

  act(() => statusUpdates.set('scanner', { state: 'scanning' }));
  await screen.findByText('scanning logged_out');

  act(() => statusUpdates.set('auth', { status: 'logged_in' }));
  await screen.findByText('scanning logged_in');
});

test('keeps unchanged statuses as they were', async () => {
  const { statusUpdates, authRenders } = setUp();
  await screen.findByText('waiting_for_ballot logged_out');
  authRenders.mockClear();

  act(() => statusUpdates.set('scanner', { state: 'scanning' }));
  act(() => statusUpdates.set('printer', { state: 'error' }));
  await screen.findByText('scanning logged_out');
  expect(authRenders).not.toHaveBeenCalled();
});

test('refetches from the endpoint when invalidated', async () => {
  const { apiClient, queryClient, getAuthStatus } = setUp();
  await screen.findByText('waiting_for_ballot logged_out');
  apiClient.getAuthStatus.mockClear();

  await act(() => queryClient.invalidateQueries(getAuthStatus.queryKey()));
  await waitFor(() => expect(apiClient.getAuthStatus).toHaveBeenCalledTimes(1));
  expect(getAuthStatus.queryKey()).toEqual(['getAuthStatus']);
});
