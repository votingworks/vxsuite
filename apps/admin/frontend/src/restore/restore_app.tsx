import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  BatteryLowAlert,
  LowDiskSpaceWarning,
  SystemCallContextProvider,
} from '@votingworks/ui';
import { RestoreAppRoot } from './restore_app_root.tsx';
import {
  type ApiClient,
  ApiClientContext,
  createApiClient,
  createQueryClient,
  systemCallApi,
} from './api.ts';
import { SessionTimeLimitTracker } from './components/session_time_limit_tracker.tsx';

const defaultApiClient = createApiClient();
const defaultQueryClient = createQueryClient();

export interface RestoreAppProps {
  apiClient?: ApiClient;
  queryClient?: QueryClient;
}

export function RestoreApp({
  // @coverage-exclude: always injected in tests
  apiClient = defaultApiClient,
  // @coverage-exclude: always injected in tests
  queryClient = defaultQueryClient,
}: RestoreAppProps): JSX.Element {
  return (
    <ApiClientContext.Provider value={apiClient}>
      <SystemCallContextProvider api={systemCallApi}>
        <QueryClientProvider client={queryClient}>
          <RestoreAppRoot />
          <SessionTimeLimitTracker />
          <LowDiskSpaceWarning />
          <BatteryLowAlert />
        </QueryClientProvider>
      </SystemCallContextProvider>
    </ApiClientContext.Provider>
  );
}
