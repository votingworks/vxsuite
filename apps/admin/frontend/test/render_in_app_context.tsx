import { createMemoryHistory, type MemoryHistory } from 'history';
import type React from 'react';
import { Router } from 'react-router-dom';

import { readElectionWithMsEitherNeitherDefinition } from '@votingworks/fixtures';
import {
  type ElectionDefinition,
  type DippedSmartCardAuth,
  constructElectionKey,
  DEV_MACHINE_ID,
  TEST_JURISDICTION,
} from '@votingworks/types';

import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  mockElectionManagerUser,
  mockSessionExpiresAt,
} from '@votingworks/test-utils';
import type { MachineConfig } from '@votingworks/admin-backend';
import {
  mockUsbDriveStatus,
  SystemCallContextProvider,
  TestErrorBoundary,
} from '@votingworks/ui';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import {
  render as testRender,
  type RenderResult,
} from './react_testing_library.tsx';
import { AppContext } from '../src/contexts/app_context.ts';
import type { Iso8601Timestamp } from '../src/config/types.ts';
import {
  ApiClientContext,
  createQueryClient,
  ElectionDefinitionApiClientContext,
} from '../src/api.ts';
import type { ApiMock } from './helpers/mock_api_client.ts';
import { SharedApiClientContext, systemCallApi } from '../src/shared_api.ts';

export const eitherNeitherElectionDefinition =
  readElectionWithMsEitherNeitherDefinition();

export interface RenderInAppContextParams {
  route?: string;
  history?: MemoryHistory;
  electionDefinition?: ElectionDefinition | null;
  configuredAt?: Iso8601Timestamp;
  isOfficialResults?: boolean;
  usbDriveStatus?: UsbDriveStatus;
  auth?: DippedSmartCardAuth.AuthStatus;
  machineConfig?: MachineConfig;
  hasPrinterAttached?: boolean;
  isElectionDefinitionEnabled?: boolean;
  apiMock?: ApiMock;
  queryClient?: QueryClient;
}

export function renderRootElement(
  component: React.ReactNode,
  {
    // If there's no apiMock given, we don't want to create one by default,
    // since the apiMock needs to have assertComplete called by the test. If
    // the test doesn't need to make API calls, then it should not pass in an
    // apiMock here, which will cause an error if the test tries to make an
    // API call.
    apiMock,
    queryClient = createQueryClient(),
  }: {
    apiMock?: ApiMock;
    queryClient?: QueryClient;
  } = {}
): RenderResult {
  const apiClient = apiMock?.apiClient;
  return testRender(
    <TestErrorBoundary>
      <ApiClientContext.Provider value={apiClient}>
        <ElectionDefinitionApiClientContext.Provider
          value={apiMock?.electionDefinitionApiClient}
        >
          <SharedApiClientContext.Provider value={apiClient}>
            <QueryClientProvider client={queryClient}>
              <SystemCallContextProvider api={systemCallApi}>
                {component}
              </SystemCallContextProvider>
            </QueryClientProvider>
          </SharedApiClientContext.Provider>
        </ElectionDefinitionApiClientContext.Provider>
      </ApiClientContext.Provider>
    </TestErrorBoundary>
  );
}

export function renderInAppContext(
  component: React.ReactNode,
  {
    route = '/',
    history = createMemoryHistory({ initialEntries: [route] }),
    electionDefinition = eitherNeitherElectionDefinition,
    configuredAt = new Date().toISOString(),
    isOfficialResults = false,
    usbDriveStatus = mockUsbDriveStatus('no_drive'),
    auth = electionDefinition
      ? {
          status: 'logged_in',
          user: mockElectionManagerUser({
            electionKey: constructElectionKey(electionDefinition.election),
          }),
          sessionExpiresAt: mockSessionExpiresAt(),
        }
      : {
          status: 'logged_out',
          reason: 'machine_locked',
        },
    machineConfig = {
      machineId: DEV_MACHINE_ID,
      codeVersion: 'dev',
      jurisdiction: TEST_JURISDICTION,
    },
    isElectionDefinitionEnabled = false,
    apiMock,
    queryClient,
  }: RenderInAppContextParams = {}
): RenderResult {
  return renderRootElement(
    <AppContext.Provider
      value={{
        electionDefinition:
          electionDefinition === null ? undefined : electionDefinition,
        configuredAt,
        isOfficialResults,
        usbDriveStatus,
        auth,
        machineConfig,
        electionPackageHash: 'test-election-package-hash',
        machineMode: 'host',
        isElectionDefinitionEnabled,
      }}
    >
      <Router history={history}>{component}</Router>
    </AppContext.Provider>,
    { apiMock, queryClient }
  );
}
