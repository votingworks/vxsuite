import { type Mock, vi } from 'vitest';
import type React from 'react';
import {
  createMockClient,
  type MockClient,
} from '@votingworks/grout-test-utils';
import {
  ACCEPTED_PAPER_TYPES,
  type BmdModelNumber,
  type AcceptedPaperType,
  type Api,
  type ElectionState,
  type MachineConfig,
  type PrintBallotProps,
  type SimpleServerStatus,
} from '@votingworks/mark-scan-backend';
import {
  type ElectionPackageConfigurationError,
  type BallotStyleId,
  DEFAULT_SYSTEM_SETTINGS,
  type DiagnosticRecord,
  type ElectionDefinition,
  type InsertedSmartCardAuth,
  type InterpretedBmdPage,
  type PollsState,
  type PrecinctId,
  type SystemSettings,
  type DiagnosticType,
  constructElectionKey,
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
import { mockMachineConfig } from './mock_machine_config.ts';
import { initialElectionState } from '../../src/app_root.tsx';
import { ApiProvider } from '../../src/api_provider.tsx';

interface CardlessVoterUserParams {
  ballotStyleId: BallotStyleId;
  precinctId: PrecinctId;
}

type MockApiClient = Omit<
  MockClient<Api>,
  | 'getAuthStatus'
  | 'getPaperHandlerState'
  | 'getUsbDriveStatus'
  | 'getIsPatDeviceConnected'
  | 'getDiskSpaceSummary'
  | 'getCandidateOrderings'
> & {
  // Because these are polled so frequently, we opt for a standard vitest mock instead of a
  // libs/test-utils mock since the latter requires every call to be explicitly mocked
  getAuthStatus: Mock;
  getPaperHandlerState: Mock;
  getUsbDriveStatus: Mock;
  getIsPatDeviceConnected: Mock;
  getDiskSpaceSummary: Mock;
  getCandidateOrderings: Mock<
    (p: { ballotStyleGroupId: string }) => Promise<CandidateOrderings | null>
  >;
};

function createMockApiClient(): MockApiClient {
  const mockApiClient = createMockClient<Api>() as unknown as MockApiClient;

  // For some reason, using an object spread to override the getAuthStatus method breaks the rest
  // of the mockApiClient, so we override like this instead
  mockApiClient.getAuthStatus = vi.fn(() =>
    Promise.resolve({ status: 'logged_out', reason: 'no_card' })
  );
  mockApiClient.getPaperHandlerState = vi.fn(() =>
    Promise.resolve('not_accepting_paper')
  );
  mockApiClient.getUsbDriveStatus = vi.fn(() =>
    Promise.resolve({ status: 'no_drive' })
  );
  mockApiClient.getIsPatDeviceConnected = vi.fn(() => Promise.resolve(false));
  mockApiClient.getDiskSpaceSummary = vi.fn(() =>
    Promise.resolve({ total: 3, used: 2, available: 1 })
  );

  mockApiClient.getCandidateOrderings = vi.fn(() => Promise.resolve(null));

  return mockApiClient;
}

/**
 * Creates a VxMarkScan specific wrapper around commonly used methods from the Grout
 * mock API client to make it easier to use for our specific test needs
 */
// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export function createApiMock() {
  const mockApiClient = createMockApiClient();

  function setAuthStatus(authStatus: InsertedSmartCardAuth.AuthStatus): void {
    mockApiClient.getAuthStatus.mockImplementation(() =>
      Promise.resolve(authStatus)
    );
  }

  function setPaperHandlerState(state: SimpleServerStatus): void {
    mockApiClient.getPaperHandlerState.mockImplementation(() =>
      Promise.resolve(state)
    );
  }

  function setUsbDriveStatus(usbDriveStatus: UsbDriveStatus): void {
    mockApiClient.getUsbDriveStatus.mockImplementation(() =>
      Promise.resolve(usbDriveStatus)
    );
  }

  const electionStateRef: { current: ElectionState } = {
    current: initialElectionState,
  };

  return {
    mockApiClient,

    setUsbDriveStatus,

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

    // Sets auth status to cardless voter logged in with the first precinct and ballot style on the election definition parameter.
    setAuthStatusCardlessVoterLoggedInWithDefaults(
      electionDefinition: ElectionDefinition
    ) {
      this.setAuthStatusCardlessVoterLoggedIn({
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        ballotStyleId: electionDefinition.election.ballotStyles[0]!.id,
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        precinctId: electionDefinition.election.precincts[0]!.id,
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

    expectPrintBallot(props: PrintBallotProps): void {
      mockApiClient.printBallot.expectRepeatedCallsWith(props).resolves();
    },

    expectGetInterpretation(
      interpretation: InterpretedBmdPage | null = null
    ): void {
      mockApiClient.getInterpretation.expectCallWith().resolves(interpretation);
    },

    expectValidateBallot(): void {
      mockApiClient.validateBallot.expectCallWith().resolves();
    },

    expectInvalidateBallot(): void {
      mockApiClient.invalidateBallot.expectCallWith().resolves();
    },

    expectConfirmInvalidateBallot(): void {
      mockApiClient.confirmInvalidateBallot.expectCallWith().resolves();
    },

    expectConfirmBallotBoxEmptied(): void {
      mockApiClient.confirmBallotBoxEmptied.expectCallWith().resolves();
    },

    // Some e2e tests repeatedly reset voter session. Each time a voter session is activated
    // setAcceptingPaperState is called.
    expectRepeatedSetAcceptingPaperState(
      paperTypes: AcceptedPaperType[] = ACCEPTED_PAPER_TYPES
    ): void {
      mockApiClient.setAcceptingPaperState
        .expectRepeatedCallsWith({ paperTypes })
        .resolves();
      setPaperHandlerState('accepting_paper');
    },

    // Mocked version of a real method on the API client
    expectSetAcceptingPaperState(
      paperTypes: AcceptedPaperType[] = ACCEPTED_PAPER_TYPES
    ): void {
      mockApiClient.setAcceptingPaperState
        .expectCallWith({ paperTypes })
        .resolves();
    },

    // Helper on the mock API client; does not exist on real API client
    setPaperHandlerState,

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

    expectEndCardlessVoterSession() {
      mockApiClient.endCardlessVoterSession.expectCallWith().resolves();
    },

    expectLogOut() {
      mockApiClient.logOut.expectCallWith().resolves();
    },

    expectEjectUsbDrive() {
      mockApiClient.ejectUsbDrive.expectCallWith().resolves();
    },

    expectSetPatDeviceIsCalibrated() {
      mockApiClient.setPatDeviceIsCalibrated.expectCallWith().resolves();
    },

    expectGetElectionState(
      electionState?: Partial<ElectionState>,
      { repeated = false } = {}
    ) {
      electionStateRef.current = electionState
        ? {
            ...electionStateRef.current,
            ...electionState,
          }
        : initialElectionState;
      (repeated
        ? mockApiClient.getElectionState.expectRepeatedCallsWith()
        : mockApiClient.getElectionState.expectCallWith()
      ).resolves(electionStateRef.current);
    },

    expectSetPollsState(pollsState: PollsState) {
      mockApiClient.setPollsState.expectCallWith({ pollsState }).resolves();
    },

    expectSetTestMode(isTestMode: boolean) {
      mockApiClient.setTestMode.expectCallWith({ isTestMode }).resolves();
    },

    expectStartPaperHandlerDiagnostic() {
      mockApiClient.startPaperHandlerDiagnostic.expectCallWith().resolves();
    },

    expectStopPaperHandlerDiagnostic() {
      mockApiClient.stopPaperHandlerDiagnostic.expectCallWith().resolves();
    },

    expectSetPollingPlace(id: string) {
      mockApiClient.setPollingPlaceId.expectCallWith({ id }).resolves();
    },

    expectGetIsAccessibleControllerInputDetected(detected: boolean = true) {
      mockApiClient.getIsAccessibleControllerInputDetected
        .expectRepeatedCallsWith()
        .resolves(detected);
    },

    setIsPatDeviceConnected(connected: boolean): void {
      mockApiClient.getIsPatDeviceConnected.mockResolvedValue(connected);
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

    expectGetMarkScanBmdModel(model: BmdModelNumber = 'bmd-150') {
      mockApiClient.getMarkScanBmdModel.expectCallWith().resolves(model);
    },

    setDiskSpaceSummary(summary?: DiskSpaceSummary) {
      mockApiClient.getDiskSpaceSummary.mockResolvedValue(
        summary ?? {
          available: 1_000_000_000,
          used: 1_000_000_000,
          total: 2_000_000_000,
        }
      );
    },

    expectRebootToVendorMenu() {
      mockApiClient.rebootToVendorMenu.expectCallWith().resolves();
    },

    expectGetUsbPortStatus() {
      mockApiClient.getUsbPortStatus
        .expectRepeatedCallsWith()
        .resolves({ enabled: true });
    },
  };
}

export type ApiMock = ReturnType<typeof createApiMock>;

export function provideApi(
  apiMock: ReturnType<typeof createApiMock>,
  children: React.ReactNode
): JSX.Element {
  return (
    <TestErrorBoundary>
      <ApiProvider apiClient={apiMock.mockApiClient}>{children}</ApiProvider>
    </TestErrorBoundary>
  );
}
