/// <reference types="kiosk-browser" />
import { BrowserRouter } from 'react-router-dom';

import { BaseLogger, LogSource } from '@votingworks/logging';
import type { QueryClient } from '@tanstack/react-query';
import {
  AppErrorBoundary,
  handleKeyboardEvent,
  LowDiskSpaceWarning,
  VisualModeDisabledOverlay,
} from '@votingworks/ui';
import React from 'react';
import { AppRoot } from './app_root.tsx';
import { type ApiClient, createApiClient, createQueryClient } from './api.ts';
import { ScanAppBase } from './scan_app_base.tsx';
import { SessionTimeLimitTracker } from './components/session_time_limit_tracker.tsx';
import { ApiProvider } from './api_provider.tsx';

export interface AppProps {
  logger?: BaseLogger;
  apiClient?: ApiClient;
  queryClient?: QueryClient;
  enableStringTranslation?: boolean;
  noAudio?: boolean;
}

export function App({
  logger = new BaseLogger(LogSource.VxScanFrontend, window.kiosk),
  // @coverage-defer
  apiClient = createApiClient(),
  queryClient = createQueryClient(),
  enableStringTranslation,
  noAudio,
}: AppProps): JSX.Element {
  React.useEffect(() => {
    document.addEventListener('keydown', handleKeyboardEvent);
    return () => document.removeEventListener('keydown', handleKeyboardEvent);
  }, []);

  return (
    <ScanAppBase>
      <BrowserRouter>
        <AppErrorBoundary
          // Maintain the required parity with the hardware test app. But also use a longer delay
          // so that, in most cases, the user will still manually power down and power up rather
          // than relying on the auto-restart as the former is more likely to resolve issues than
          // the latter.
          autoRestartInSeconds={600}
          logger={logger}
          primaryMessage="Ask a poll worker to restart the scanner."
        >
          <ApiProvider
            queryClient={queryClient}
            apiClient={apiClient}
            enableStringTranslation={enableStringTranslation}
            noAudio={noAudio}
          >
            <AppRoot />
            <VisualModeDisabledOverlay />
            <SessionTimeLimitTracker />
            <LowDiskSpaceWarning />
          </ApiProvider>
        </AppErrorBoundary>
      </BrowserRouter>
    </ScanAppBase>
  );
}
