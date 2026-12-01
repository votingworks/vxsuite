/// <reference types="kiosk-browser" />
import { BrowserRouter } from 'react-router-dom';

import { BaseLogger, LogSource } from '@votingworks/logging';
import type { QueryClient } from '@tanstack/react-query';
import {
  AppErrorBoundary,
  LowDiskSpaceWarning,
  VisualModeDisabledOverlay,
} from '@votingworks/ui';
import { AppRoot } from './app_root.tsx';
import { type ApiClient, createApiClient, createQueryClient } from './api.ts';
import { SessionTimeLimitTracker } from './components/session_time_limit_tracker.tsx';
import { ApiProvider } from './api_provider.tsx';
import { MarkAppBase } from './mark_app_base.tsx';

window.oncontextmenu = (e: MouseEvent): void => {
  e.preventDefault();
};

export interface Props {
  logger?: BaseLogger;
  apiClient?: ApiClient;
  queryClient?: QueryClient;
  enableStringTranslation?: boolean;
  noAudio?: boolean;
}

export function App({
  logger = new BaseLogger(LogSource.VxMarkFrontend, window.kiosk),
  apiClient = createApiClient(),
  queryClient = createQueryClient(),
  enableStringTranslation,
  noAudio,
}: Props): JSX.Element {
  return (
    <MarkAppBase>
      <BrowserRouter>
        <AppErrorBoundary
          // Maintain the required parity with the hardware test app. But also use a longer delay
          // so that, in most cases, the user will still manually power down and power up rather
          // than relying on the auto-restart as the former is more likely to resolve issues than
          // the latter.
          autoRestartInSeconds={600}
          logger={logger}
          primaryMessage="Ask a poll worker to restart the ballot marking device."
        >
          <ApiProvider
            queryClient={queryClient}
            apiClient={apiClient}
            enableStringTranslation={enableStringTranslation}
            noAudio={noAudio}
          >
            <VisualModeDisabledOverlay />
            <AppRoot />
            <SessionTimeLimitTracker />
            <LowDiskSpaceWarning />
          </ApiProvider>
        </AppErrorBoundary>
      </BrowserRouter>
    </MarkAppBase>
  );
}
