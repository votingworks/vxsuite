import type React from 'react';

import { type Mock, vi } from 'vitest';
import {
  createMockClient,
  type MockClient,
} from '@votingworks/grout-test-utils';
import type {
  Api,
  BarcodeActivationMode,
  BarcodePrintRequest,
  MachineConfig,
  ElectionState,
  PrintBallotProps,
} from '@votingworks/mark-backend';
import {
  type ElectionPackageConfigurationError,
  type BallotStyleId,
  DEFAULT_SYSTEM_SETTINGS,
  type ElectionDefinition,
  type InsertedSmartCardAuth,
  type PollsState,
  type PrecinctId,
  type SystemSettings,
  type PrinterStatus,
  type PrinterConfig,
  type PrintJobId,
  type PrintJobStatus,
  constructElectionKey,
  type DiagnosticRecord,
  type DiagnosticType,
  type CandidateOrderings,
} from '@votingworks/types';
import {
  mockCardlessVoterUser,
  mockElectionManagerUser,
  mockPollWorkerUser,
  mockSessionExpiresAt,
  mockSystemAdministratorUser,
  mockVendorUser,
} from '@votingworks/test-utils';
import { err, ok, type Result } from '@votingworks/basics';
import type { DiskSpaceSummary } from '@votingworks/utils';
import { TestErrorBoundary } from '@votingworks/ui';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import type { QueryClient } from '@tanstack/react-query';
import { mockMachineConfig } from './mock_machine_config.ts';
import { initialElectionState } from '../../src/app_root.tsx';
import { ApiProvider } from '../../src/api_provider.tsx';

export const MOCK_PRINT_JOB_ID: PrintJobId = 1;

// the below is copied from libs/printing to avoid importing a backend package
export const MOCK_PRINTER_CONFIG: PrinterConfig = {
  label: 'HP LaserJet Pro M404',
  vendorId: 1008,
  productId: 49450,
  baseDeviceUri: 'usb://HP/LaserJet%20Pro%20M404-M405',
  ppd: 'generic-postscript-driver.ppd',
  supportsIpp: true,
};

interface CardlessVoterUserParams {
  ballotStyleId: BallotStyleId;
  precinctId: PrecinctId;
}

type MockApiClient = Omit<
  MockClient<Api>,
  | 'getAuthStatus'
  | 'getUsbDriveStatus'
  | 'getPrinterStatus'
  | 'getAccessibleControllerConnected'
  | 'getBarcodeConnected'
  | 'getPatInputConnected'
  | 'getDiskSpaceSummary'
  | 'getPrintJobStatus'
  | 'getElectionState'
  | 'getBarcodeActivationMode'
  | 'getPendingBarcodePrintRequest'
  | 'clearPendingBarcodePrintRequest'
  | 'getCandidateOrderings'
> & {
  // Because these are polled so frequently, we opt for a standard vitest mock instead of a
  // libs/test-utils mock since the latter requires every call to be explicitly mocked
  getAuthStatus: Mock;
  getPrinterStatus: Mock;
  getUsbDriveStatus: Mock;
  getAccessibleControllerConnected: Mock;
  getBarcodeConnected: Mock;
  getPatInputConnected: Mock;
  getDiskSpaceSummary: Mock;
  getPrintJobStatus: Mock;
  getElectionState: Mock;
  getBarcodeActivationMode: Mock;
  getPendingBarcodePrintRequest: Mock;
  clearPendingBarcodePrintRequest: Mock;
  getCandidateOrderings: Mock<
    (p: { ballotStyleGroupId: string }) => Promise<CandidateOrderings | null>
  >;
};

function createMockApiClient(): MockApiClient {
  const mockApiClient = createMockClient<Api>() as unknown as MockApiClient;

  // For some reason, using an object spread to override the polling methods breaks the rest
  // of the mockApiClient, so we override like this instead
  mockApiClient.getAuthStatus = vi.fn(() =>
    Promise.resolve({ status: 'logged_out', reason: 'no_card' })
  );
  mockApiClient.getPrinterStatus = vi.fn(() =>
    Promise.resolve({
      connected: true,
      config: MOCK_PRINTER_CONFIG,
    })
  );
  mockApiClient.getUsbDriveStatus = vi.fn(() =>
    Promise.resolve({ status: 'no_drive' })
  );
  mockApiClient.getAccessibleControllerConnected = vi.fn(() =>
    Promise.resolve(true)
  );
  mockApiClient.getBarcodeConnected = vi.fn(() => Promise.resolve(true));
  mockApiClient.getPatInputConnected = vi.fn(() => Promise.resolve(true));
  mockApiClient.getDiskSpaceSummary = vi.fn(() =>
    Promise.resolve({ total: 3, used: 2, available: 1 })
  );
  // Polled while a print job is in flight. Jobs succeed unless a test says
  // otherwise, so most tests need not set this up.
  mockApiClient.getPrintJobStatus = vi.fn(() =>
    Promise.resolve(ok({ outcome: 'sent-to-printer' }))
  );

  mockApiClient.getCandidateOrderings = vi.fn(() => Promise.resolve(null));

  return mockApiClient;
}

/**
 * Creates a VxMark specific wrapper around commonly used methods from the Grout
 * mock API client to make it easier to use for our specific test needs
 */
// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export function createApiMock() {
  const mockApiClient = createMockApiClient();

  mockApiClient.getPrintCalibration
    .expectOptionalRepeatedCallsWith()
    .resolves({ offsetMmX: 0, offsetMmY: 0 });

  function setAuthStatus(authStatus: InsertedSmartCardAuth.AuthStatus): void {
    mockApiClient.getAuthStatus.mockImplementation(() =>
      Promise.resolve(authStatus)
    );
  }

  function setPrinterStatus(printerStatus: Partial<PrinterStatus> = {}): void {
    mockApiClient.getPrinterStatus.mockImplementation(() =>
      Promise.resolve({
        connected: true,
        config: MOCK_PRINTER_CONFIG,
        ...printerStatus,
      })
    );
  }

  function setPrintJobStatus(printJobStatus: PrintJobStatus): void {
    mockApiClient.getPrintJobStatus.mockImplementation(() =>
      Promise.resolve(ok(printJobStatus))
    );
  }

  function setUsbDriveStatus(usbDriveStatus: UsbDriveStatus): void {
    mockApiClient.getUsbDriveStatus.mockImplementation(() =>
      Promise.resolve(usbDriveStatus)
    );
  }

  function setAccessibleControllerConnected(connected: boolean): void {
    mockApiClient.getAccessibleControllerConnected.mockImplementation(() =>
      Promise.resolve(connected)
    );
  }

  function setPatInputConnected(connected: boolean): void {
    mockApiClient.getPatInputConnected.mockImplementation(() =>
      Promise.resolve(connected)
    );
  }

  function setBarcodeConnected(connected: boolean): void {
    mockApiClient.getBarcodeConnected.mockImplementation(() =>
      Promise.resolve(connected)
    );
  }

  const electionStateRef: { current: ElectionState } = {
    current: initialElectionState,
  };

  mockApiClient.getElectionState = vi.fn(() =>
    Promise.resolve({ ...electionStateRef.current })
  );

  let barcodeActivationMode: BarcodeActivationMode = 'voter_session';
  mockApiClient.getBarcodeActivationMode = vi.fn(() =>
    Promise.resolve(barcodeActivationMode)
  );

  let pendingBarcodePrintRequest: BarcodePrintRequest | null = null;
  mockApiClient.getPendingBarcodePrintRequest = vi.fn(() =>
    Promise.resolve(pendingBarcodePrintRequest)
  );
  mockApiClient.clearPendingBarcodePrintRequest = vi.fn(() => {
    pendingBarcodePrintRequest = null;
    return Promise.resolve();
  });

  return {
    mockApiClient,

    setPrinterStatus,

    setPrintJobStatus,

    setUsbDriveStatus,

    setAccessibleControllerConnected,

    setPatInputConnected,

    setBarcodeConnected,

    setBarcodeActivationMode(mode: BarcodeActivationMode) {
      barcodeActivationMode = mode;
    },

    setPendingBarcodePrintRequest(request: BarcodePrintRequest | null) {
      pendingBarcodePrintRequest = request;
    },

    setAuthStatus,

    setAuthStatusVendorLoggedIn() {
      setAuthStatus({
        status: 'logged_in',
        user: mockVendorUser(),
        sessionExpiresAt: mockSessionExpiresAt(),
      });
    },

    setAuthStatusSystemAdministratorLoggedIn() {
      setAuthStatus({
        status: 'logged_in',
        user: mockSystemAdministratorUser(),
        sessionExpiresAt: mockSessionExpiresAt(),
      });
    },

    setAuthStatusElectionManagerLoggedIn(
      electionDefinition: ElectionDefinition
    ) {
      setAuthStatus({
        status: 'logged_in',
        user: mockElectionManagerUser({
          electionKey: constructElectionKey(electionDefinition.election),
        }),
        sessionExpiresAt: mockSessionExpiresAt(),
      });
    },

    setAuthStatusPollWorkerLoggedIn(
      electionDefinition: ElectionDefinition,
      options: {
        cardlessVoterUserParams?: CardlessVoterUserParams;
      } = {}
    ) {
      const { cardlessVoterUserParams } = options;

      setAuthStatus({
        status: 'logged_in',
        user: mockPollWorkerUser({
          electionKey: constructElectionKey(electionDefinition.election),
        }),
        sessionExpiresAt: mockSessionExpiresAt(),
        cardlessVoterUser: cardlessVoterUserParams
          ? mockCardlessVoterUser(cardlessVoterUserParams)
          : undefined,
      });
    },

    setAuthStatusCardlessVoterLoggedIn(
      cardlessVoterUserParams: CardlessVoterUserParams
    ) {
      setAuthStatus({
        status: 'logged_in',
        user: mockCardlessVoterUser(cardlessVoterUserParams),
        sessionExpiresAt: mockSessionExpiresAt(),
      });
    },

    setAuthStatusLoggedOut(
      reason: InsertedSmartCardAuth.LoggedOut['reason'] = 'no_card'
    ) {
      setAuthStatus({
        status: 'logged_out',
        reason,
      });
    },

    expectGetElectionRecord(electionDefinition: ElectionDefinition | null) {
      mockApiClient.getElectionRecord.expectCallWith().resolves(
        electionDefinition && {
          electionDefinition,
          electionPackageHash: 'test-election-package-hash',
        }
      );
    },

    expectGetSystemSettings(
      systemSettings: SystemSettings = DEFAULT_SYSTEM_SETTINGS
    ) {
      mockApiClient.getSystemSettings.expectCallWith().resolves(systemSettings);
    },

    expectGetMachineConfig(props: Partial<MachineConfig> = {}): void {
      mockApiClient.getMachineConfig
        .expectCallWith()
        .resolves(mockMachineConfig(props));
    },

    expectGetMachineConfigToError(): void {
      mockApiClient.getMachineConfig.expectCallWith().throws('unexpected_err');
    },

    expectUnconfigureMachine(): void {
      mockApiClient.unconfigureMachine.expectCallWith().resolves();
    },

    expectConfigureElectionPackageFromUsb(
      electionDefinition: ElectionDefinition
    ): void {
      const result: Result<
        ElectionDefinition,
        ElectionPackageConfigurationError
      > = ok(electionDefinition);
      mockApiClient.configureElectionPackageFromUsb
        .expectCallWith()
        .resolves(result);
    },

    expectConfigureElectionPackageFromUsbError(
      error: ElectionPackageConfigurationError
    ): void {
      const result: Result<
        ElectionDefinition,
        ElectionPackageConfigurationError
      > = err(error);
      mockApiClient.configureElectionPackageFromUsb
        .expectCallWith()
        .resolves(result);
    },

    expectLogOut() {
      mockApiClient.logOut.expectCallWith().resolves();
    },

    expectEjectUsbDrive() {
      mockApiClient.ejectUsbDrive.expectCallWith().resolves();
    },

    expectEjectUsbDriveToError() {
      mockApiClient.ejectUsbDrive.expectCallWith().throws('eject_error');
    },

    expectGetElectionState(electionState?: Partial<ElectionState>) {
      electionStateRef.current = electionState
        ? {
            ...electionStateRef.current,
            ...electionState,
          }
        : initialElectionState;
    },

    expectSetPollsState(pollsState: PollsState) {
      mockApiClient.setPollsState.expectCallWith({ pollsState }).resolves();
    },

    expectSetBarcodeActivationMode(mode: BarcodeActivationMode) {
      mockApiClient.setBarcodeActivationMode
        .expectCallWith({ mode })
        .resolves();
    },

    expectSetTestMode(isTestMode: boolean) {
      mockApiClient.setTestMode.expectCallWith({ isTestMode }).resolves();
    },

    expectPrintBallot(
      input: Omit<PrintBallotProps, 'languageCode'> & {
        languageCode?: string;
      }
    ) {
      mockApiClient.printBallot
        .expectRepeatedCallsWith({
          languageCode: 'en',
          ...input,
        })
        .resolves(MOCK_PRINT_JOB_ID);
    },

    setDiskSpaceSummary(summary?: DiskSpaceSummary) {
      mockApiClient.getDiskSpaceSummary.mockResolvedValue(
        summary ?? { total: 3, used: 2, available: 1 }
      );
    },

    expectRebootToVendorMenu() {
      mockApiClient.rebootToVendorMenu.expectCallWith().resolves();
    },

    expectGetUsbPortStatus(enabled = true) {
      mockApiClient.getUsbPortStatus
        .expectRepeatedCallsWith()
        .resolves({ enabled });
    },

    expectToggleUsbPorts(action: 'disable' | 'enable') {
      mockApiClient.toggleUsbPorts.expectCallWith({ action }).resolves();
    },

    expectPlaySound(name: 'alarm' | 'chime' | 'error' | 'success' | 'warning') {
      mockApiClient.playSound.expectCallWith({ name }).resolves();
    },

    expectPlaySoundRepeated(
      name: 'alarm' | 'chime' | 'error' | 'success' | 'warning'
    ) {
      mockApiClient.playSound.expectRepeatedCallsWith({ name }).resolves();
    },

    expectAddDiagnosticRecord(record: Omit<DiagnosticRecord, 'timestamp'>) {
      mockApiClient.addDiagnosticRecord.expectCallWith(record).resolves();
    },

    expectGetMostRecentDiagnostic(
      diagnosticType: DiagnosticType,
      record?: DiagnosticRecord
    ) {
      mockApiClient.getMostRecentDiagnostic
        .expectCallWith({ diagnosticType })
        .resolves(record ?? null);
    },

    expectClearLastBarcodeScan() {
      mockApiClient.clearLastBarcodeScan.expectRepeatedCallsWith().resolves();
    },

    expectGetMostRecentBarcodeScan(
      scan?: { data: string; timestamp: Date } | null
    ) {
      mockApiClient.getMostRecentBarcodeScan
        .expectRepeatedCallsWith()
        .resolves(scan ?? null);
    },

    expectLogUpsDiagnosticOutcome(outcome: 'pass' | 'fail') {
      mockApiClient.logUpsDiagnosticOutcome
        .expectCallWith({ outcome })
        .resolves();
    },
  };
}

export type ApiMock = ReturnType<typeof createApiMock>;

export function provideApi(
  apiMock: ReturnType<typeof createApiMock>,
  children: React.ReactNode,
  queryClient?: QueryClient
): JSX.Element {
  return (
    <TestErrorBoundary>
      <ApiProvider apiClient={apiMock.mockApiClient} queryClient={queryClient}>
        {children}
      </ApiProvider>
    </TestErrorBoundary>
  );
}
