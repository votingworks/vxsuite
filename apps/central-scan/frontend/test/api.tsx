import { type Mock, vi } from 'vitest';
import type React from 'react';
import type {
  Api,
  MachineConfig,
  NetworkStatus,
  ScanStatus,
} from '@votingworks/central-scan-backend';
import {
  createMockClient,
  type MockClient,
} from '@votingworks/grout-test-utils';
import {
  constructElectionKey,
  DEFAULT_SYSTEM_SETTINGS,
  type DiagnosticOutcome,
  type DiagnosticRecord,
  type DippedSmartCardAuth,
  type ElectionDefinition,
  type Id,
  type SystemSettings,
} from '@votingworks/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { SystemCallContextProvider, TestErrorBoundary } from '@votingworks/ui';
import type { BatteryInfo } from '@votingworks/backend';
import type { DiskSpaceSummary } from '@votingworks/utils';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import { deferred, type Deferred, ok } from '@votingworks/basics';
import {
  mockPollWorkerUser,
  mockSessionExpiresAt,
  mockVendorUser,
} from '@votingworks/test-utils';
import {
  ApiClientContext,
  createQueryClient,
  systemCallApi,
} from '../src/api.ts';
import { DEFAULT_STATUS } from './fixtures.ts';
import { screen } from './react_testing_library.tsx';

export type MockApiClient = Omit<
  MockClient<Api>,
  | 'getBatteryInfo'
  | 'getDiscardedBatches'
  | 'getDiskSpaceSummary'
  | 'getNetworkStatus'
> & {
  // Because these are queried so often, we opt for a standard vitest mock instead of a
  // libs/test-utils mock since the latter requires every call to be explicitly mocked
  getBatteryInfo: Mock;
  getDiscardedBatches: Mock;
  getDiskSpaceSummary: Mock;
  getNetworkStatus: Mock;
};

export function createMockApiClient(): MockApiClient {
  const mockApiClient = createMockClient<Api>();
  // For some reason, using an object spread to override the polling methods breaks the rest
  // of the mockApiClient, so we override like this instead
  (mockApiClient.getBatteryInfo as unknown as Mock) = vi.fn(() =>
    Promise.resolve({ level: 1, discharging: false })
  );
  (mockApiClient.getNetworkStatus as unknown as Mock) = vi.fn(() =>
    Promise.resolve<NetworkStatus>({
      isEnabled: false,
      connection: { status: 'offline' },
    })
  );
  (mockApiClient.getDiscardedBatches as unknown as Mock) = vi.fn(() =>
    Promise.resolve(null)
  );
  (mockApiClient.getDiskSpaceSummary as unknown as Mock) = vi.fn(() =>
    Promise.resolve({ total: 3, used: 2, available: 1 })
  );
  return mockApiClient as unknown as MockApiClient;
}

export function mockPollWorkerAuth(
  electionDefinition: ElectionDefinition
): DippedSmartCardAuth.PollWorkerLoggedIn {
  return {
    status: 'logged_in',
    user: mockPollWorkerUser({
      electionKey: constructElectionKey(electionDefinition.election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };
}

/**
 * Creates a VxCentralScan specific wrapper around commonly used methods from the Grout
 * mock API client to make it easier to use for our specific test needs
 */
// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export function createApiMock(
  apiClient: MockApiClient = createMockApiClient()
) {
  return {
    apiClient,

    assertComplete: apiClient.assertComplete,

    setAuthStatus(authStatus: DippedSmartCardAuth.AuthStatus) {
      apiClient.getAuthStatus.expectRepeatedCallsWith().resolves(authStatus);
    },

    expectLogOut() {
      apiClient.logOut.expectCallWith().resolves();
    },

    expectCheckPin(pin: string) {
      apiClient.checkPin.expectCallWith({ pin }).resolves();
    },

    setUsbDriveStatus(usbDriveStatus: UsbDriveStatus) {
      apiClient.getUsbDriveStatus
        .expectRepeatedCallsWith()
        .resolves(usbDriveStatus);
    },

    setStatus(status: ScanStatus = DEFAULT_STATUS) {
      apiClient.getStatus.expectRepeatedCallsWith().resolves(status);
    },

    expectEjectUsbDrive() {
      apiClient.ejectUsbDrive.expectCallWith().resolves();
    },

    setBatteryInfo(batteryInfo: Partial<BatteryInfo>) {
      apiClient.getBatteryInfo.mockResolvedValue({
        level: 1,
        discharging: false,
        ...batteryInfo,
      });
    },

    expectGetMachineConfig(machineConfig: Partial<MachineConfig> = {}) {
      apiClient.getMachineConfig.expectRepeatedCallsWith().resolves({
        codeVersion: 'dev',
        machineId: '0001',
        ...machineConfig,
      });
    },

    expectGetSystemSettings(systemSettings?: SystemSettings) {
      apiClient.getSystemSettings
        .expectRepeatedCallsWith()
        .resolves(systemSettings ?? DEFAULT_SYSTEM_SETTINGS);
    },
    setNetworkStatus(
      networkStatus: NetworkStatus = {
        isEnabled: false,
        connection: { status: 'offline' },
      }
    ) {
      apiClient.getNetworkStatus.mockResolvedValue(networkStatus);
    },

    expectGetElectionRecord(electionDefinition: ElectionDefinition | null) {
      apiClient.getElectionRecord.expectRepeatedCallsWith().resolves(
        electionDefinition && {
          electionDefinition,
          electionPackageHash: 'test-election-package-hash',
        }
      );
    },

    expectGetTestMode(testMode: boolean) {
      apiClient.getTestMode.expectRepeatedCallsWith().resolves(testMode);
    },

    expectGetImprintingStatus(
      imprintingStatus = {
        isImprinterDetected: true,
        isImprintingEnabled: true,
      }
    ) {
      apiClient.getImprintingStatus
        .expectRepeatedCallsWith()
        .resolves(imprintingStatus);
    },

    expectSetIsImprintingEnabled(isImprintingEnabled: boolean) {
      apiClient.setIsImprintingEnabled
        .expectCallWith({ isImprintingEnabled })
        .resolves();
    },

    expectGetDoubleFeedEjectionStatus(
      status = { isSupported: false, isEnabled: true }
    ) {
      apiClient.getDoubleFeedEjectionStatus
        .expectRepeatedCallsWith()
        .resolves(status);
    },

    expectSetIsDoubleFeedEjectionEnabled(isEnabled: boolean) {
      apiClient.setIsDoubleFeedEjectionEnabled
        .expectCallWith({ isEnabled })
        .resolves();
    },

    expectGetPollingPlaceId(pollingPlaceId: string | null = null) {
      apiClient.getPollingPlaceId
        .expectRepeatedCallsWith()
        .resolves(pollingPlaceId);
    },

    expectSetPollingPlaceId(input: { id: string }) {
      apiClient.setPollingPlaceId.expectCallWith(input).resolves();
    },

    expectConfigure(electionDefinition: ElectionDefinition) {
      apiClient.configureFromElectionPackageOnUsbDrive
        .expectCallWith()
        .resolves(ok(electionDefinition));
    },

    expectScanBatch() {
      apiClient.scanBatch.expectCallWith().resolves();
    },

    expectPauseBatch() {
      apiClient.pauseBatch.expectCallWith().resolves();
    },

    expectResumeBatch() {
      apiClient.resumeBatch.expectCallWith().resolves();
    },

    expectSaveBatch() {
      apiClient.saveBatch.expectCallWith().resolves();
    },

    expectDiscardBatch() {
      apiClient.discardBatch.expectCallWith().resolves();
    },

    expectGetSheetForReview(
      sheetId: Id,
      sheetForReview: Awaited<
        ReturnType<(typeof apiClient)['getSheetForReview']>
      >
    ) {
      apiClient.getSheetForReview
        .expectRepeatedCallsWith({ sheetId })
        .resolves(sheetForReview);
    },

    expectAcceptSheet() {
      apiClient.acceptSheet.expectCallWith().resolves();
    },

    expectRejectSheet() {
      apiClient.rejectSheet.expectCallWith().resolves();
    },

    expectExportCastVoteRecords() {
      apiClient.exportCastVoteRecordsToUsbDrive.expectCallWith().resolves(ok());
    },

    expectSetTestMode(testMode: boolean) {
      apiClient.setTestMode.expectCallWith({ testMode }).resolves();
    },

    expectUnconfigure(input: { ignoreBackupRequirement: boolean }) {
      apiClient.unconfigure.expectCallWith(input).resolves();
    },

    /** Like `expectUnconfigure`, but the caller controls when it resolves. */
    expectUnconfigureDeferred(input: {
      ignoreBackupRequirement: boolean;
    }): Deferred<void> {
      const result = deferred<void>();
      apiClient.unconfigure.expectCallWith(input).returns(result.promise);
      return result;
    },

    expectDeleteBatch(input: { batchId: string }) {
      apiClient.deleteBatch.expectCallWith(input).resolves();
    },

    expectClearBallotData() {
      apiClient.clearBallotData.expectCallWith().resolves();
    },

    /** Like `expectClearBallotData`, but the caller controls when it resolves. */
    expectClearBallotDataDeferred(): Deferred<void> {
      const result = deferred<void>();
      apiClient.clearBallotData.expectCallWith().returns(result.promise);
      return result;
    },

    expectGetMostRecentScannerDiagnostic(diagnostic?: DiagnosticRecord) {
      apiClient.getMostRecentScannerDiagnostic
        .expectCallWith()
        .resolves(diagnostic ?? null);
    },

    expectGetMostRecentUpsDiagnostic(diagnostic?: DiagnosticRecord) {
      apiClient.getMostRecentUpsDiagnostic
        .expectCallWith()
        .resolves(diagnostic ?? null);
    },

    expectLogMostRecentUpsDiagnosticOutcome(input: {
      outcome: DiagnosticOutcome;
    }) {
      apiClient.logUpsDiagnosticOutcome.expectCallWith(input).resolves();
    },

    setDiskSpaceSummary(summary?: DiskSpaceSummary) {
      apiClient.getDiskSpaceSummary.mockResolvedValue(
        summary ?? { total: 3, used: 2, available: 1 }
      );
    },

    expectRebootToVendorMenu() {
      apiClient.rebootToVendorMenu.expectCallWith().resolves();
    },

    async authenticateAsVendor(
      lockScreenText = 'VxCentralScan Locked'
    ): Promise<void> {
      // First verify that we're logged out
      await screen.findByText(lockScreenText);

      this.setAuthStatus({
        status: 'logged_in',
        user: mockVendorUser(),
        sessionExpiresAt: mockSessionExpiresAt(),
      });
      await screen.findByText('Lock Machine');
    },

    async authenticateAsPollWorker(
      electionDefinition: ElectionDefinition,
      lockScreenText = 'VxCentralScan Locked',
      postAuthText = 'Lock Machine'
    ): Promise<void> {
      await screen.findByText(lockScreenText);

      this.setAuthStatus(mockPollWorkerAuth(electionDefinition));
      await screen.findByText(postAuthText);
    },

    expectGetUsbPortStatus() {
      apiClient.getUsbPortStatus
        .expectRepeatedCallsWith()
        .resolves({ enabled: true });
    },
  };
}

export type ApiMock = ReturnType<typeof createApiMock>;

export function provideApi(
  apiMock: ApiMock,
  children: React.ReactNode
): JSX.Element {
  return (
    <TestErrorBoundary>
      <ApiClientContext.Provider value={apiMock.apiClient}>
        <QueryClientProvider client={createQueryClient()}>
          <SystemCallContextProvider api={systemCallApi}>
            {children}
          </SystemCallContextProvider>
        </QueryClientProvider>
      </ApiClientContext.Provider>
    </TestErrorBoundary>
  );
}
