import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { BatteryLowAlert, LowDiskSpaceWarning } from '@votingworks/ui';
import { ClientAppRoot } from './client_app_root.tsx';
import {
  type ApiClient,
  ApiClientContext,
  createApiClient,
  createQueryClient,
} from './api.ts';
import { SessionTimeLimitTracker } from './components/session_time_limit_tracker.tsx';
import { SharedApiClientContext } from '../shared_api.ts';

export interface ClientAppProps {
  apiClient?: ApiClient;
  queryClient?: QueryClient;
}

export function ClientApp({
  apiClient,
  // @coverage-defer
  queryClient = createQueryClient(),
}: ClientAppProps): JSX.Element {
  // @coverage-defer
  const resolvedApiClient = apiClient ?? createApiClient();
  return (
    <ApiClientContext.Provider value={resolvedApiClient}>
      <SharedApiClientContext.Provider value={resolvedApiClient}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ClientAppRoot />
            <SessionTimeLimitTracker />
            <LowDiskSpaceWarning />
            <BatteryLowAlert />
          </BrowserRouter>
        </QueryClientProvider>
      </SharedApiClientContext.Provider>
    </ApiClientContext.Provider>
  );
}
