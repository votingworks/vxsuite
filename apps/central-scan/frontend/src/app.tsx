/// <reference types="kiosk-browser" />
import { BrowserRouter } from 'react-router-dom';
import { BaseLogger, LogSource } from '@votingworks/logging';
import {
  AppBase,
  AppErrorBoundary,
  BatteryLowAlert,
  LowDiskSpaceWarning,
  SystemCallContextProvider,
} from '@votingworks/ui';
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppRoot, type AppRootProps } from './app_root.tsx';
import {
  type ApiClient,
  ApiClientContext,
  createApiClient,
  createQueryClient,
  systemCallApi,
} from './api.ts';
import { SessionTimeLimitTracker } from './components/session_time_limit_tracker.tsx';

export interface Props {
  logger?: AppRootProps['logger'];
  apiClient?: ApiClient;
  queryClient?: QueryClient;
}

export function App({
  logger = new BaseLogger(LogSource.VxCentralScanFrontend, window.kiosk),
  // @coverage-defer
  apiClient = createApiClient(),
  queryClient = createQueryClient(),
}: Props): JSX.Element {
  return (
    <BrowserRouter>
      <AppBase
        defaultColorMode="desktop"
        defaultSizeMode="desktop"
        screenType="lenovoThinkpad15"
        showScrollBars
      >
        <AppErrorBoundary logger={logger}>
          <ApiClientContext.Provider value={apiClient}>
            <QueryClientProvider client={queryClient}>
              <SystemCallContextProvider api={systemCallApi}>
                <AppRoot logger={logger} />
                <SessionTimeLimitTracker />
                <LowDiskSpaceWarning />
                <BatteryLowAlert />
              </SystemCallContextProvider>
            </QueryClientProvider>
          </ApiClientContext.Provider>
        </AppErrorBoundary>
      </AppBase>
    </BrowserRouter>
  );
}
