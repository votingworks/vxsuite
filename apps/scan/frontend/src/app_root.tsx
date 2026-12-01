import {
  SetupCardReaderPage,
  UnlockMachineScreen,
  useQueryChangeListener,
  VendorScreen,
  PatDeviceCalibrationPage,
  PatDeviceContextProvider,
  Keybinding,
} from '@votingworks/ui';
import {
  isSystemAdministratorAuth,
  isElectionManagerAuth,
  isPollWorkerAuth,
  isVendorAuth,
} from '@votingworks/utils';

import { assert } from '@votingworks/basics';
import { useCallback, useEffect, useState } from 'react';
import { LoadingConfigurationScreen } from './screens/loading_configuration_screen.tsx';
import { ElectionManagerScreen } from './screens/election_manager_screen.tsx';
import { InvalidCardScreen } from './screens/invalid_card_screen.tsx';
import { PollsNotOpenScreen } from './screens/polls_not_open_screen.tsx';
import { PollWorkerScreen } from './screens/poll_worker_screen.tsx';
import { CardErrorScreen } from './screens/card_error_screen.tsx';
import { InternalConnectionProblemScreen } from './screens/internal_connection_problem_screen.tsx';
import { InsertUsbScreen } from './screens/insert_usb_screen.tsx';
import { UnconfiguredPollingPlaceScreen } from './screens/unconfigured_polling_place_screen.tsx';
import { UnconfiguredElectionScreenWrapper } from './screens/unconfigured_election_screen_wrapper.tsx';
import {
  checkPin,
  getAuthStatus,
  getConfig,
  getPollsInfo,
  getPrinterStatus,
  getScannerStatus,
  getUsbDriveStatus,
  unconfigureElection,
  useApiClient,
  useStatusUpdates,
} from './api.ts';
import { VoterScreen } from './screens/voter_screen.tsx';
import { LoginPromptScreen } from './screens/login_prompt_screen.tsx';
import { CastVoteRecordSyncRequiredScreen } from './screens/cast_vote_record_sync_required_screen.tsx';
import { SystemAdministratorScreen } from './screens/system_administrator_screen.tsx';
import { ScannerCoverOpenScreen } from './screens/scanner_cover_open_screen.tsx';
import { PrinterCoverOpenScreen } from './screens/printer_cover_open_screen.tsx';
import { ScannerDoubleFeedCalibrationScreen } from './screens/scanner_double_feed_calibration_screen.tsx';
import { useSessionSettingsManager } from './utils/use_session_settings_manager.ts';
import { ScannerImageSensorCalibrationScreen } from './screens/scanner_image_sensor_calibration_screen.tsx';
import { AccessibilityInputDisconnectedScreen } from './screens/accessibility_input_disconnected_screen.tsx';
import { PatCalibrationScreenWrapper } from './components/pat_calibration_screen_wrapper.tsx';

export function AppRoot(): JSX.Element | null {
  const [
    shouldStayOnCastVoteRecordSyncRequiredScreen,
    setShouldStayOnCastVoteRecordSyncRequiredScreen,
  ] = useState(false);

  const apiClient = useApiClient();
  const authStatusQuery = getAuthStatus.useQuery();
  const configQuery = getConfig.useQuery();
  const pollsInfoQuery = getPollsInfo.useQuery();
  const usbDriveStatusQuery = getUsbDriveStatus.useQuery();
  const checkPinMutation = checkPin.useMutation();
  const unconfigureMutation = unconfigureElection.useMutation();

  useStatusUpdates();
  const scannerStatusQuery = getScannerStatus.useQuery();
  const printerStatusQuery = getPrinterStatus.useQuery();

  const sessionSettingsManager = useSessionSettingsManager();
  useQueryChangeListener(authStatusQuery, {
    select: ({ status }) => status,
    onChange: (newStatus, previousStatus) => {
      // Cache voter settings and reset to default theme when election official logs in
      if (previousStatus === 'logged_out') {
        sessionSettingsManager.pauseSession();
      }
      // Reset to previous voter settings when election official logs out
      else if (previousStatus === 'logged_in' && newStatus === 'logged_out') {
        sessionSettingsManager.resumeSession();
      }
    },
  });

  // Reset voter settings and PAT calibration state when a voter session ends
  // without a ballot being accepted (e.g. a rejected or returned ballot).
  // Excluded transitions:
  // - paused -> waiting_for_ballot: returning from an election official screen
  // - accepted -> waiting_for_ballot: handled by VoterScreen
  useQueryChangeListener(scannerStatusQuery, {
    select: ({ state }) => state,
    onChange: (newState, previousState) => {
      if (
        previousState &&
        previousState !== 'waiting_for_ballot' &&
        previousState !== 'paused' &&
        previousState !== 'accepted' &&
        newState === 'waiting_for_ballot'
      ) {
        sessionSettingsManager.startNewSession();
      }
    },
  });

  // This state value allows to surface the accessibility input disconnected alarm only if the
  // input is at some point connected. If this input is never connected to begin with, we don't
  // want to block operations on it.
  const [accessibilityInputDisconnected, setAccessibilityInputDisconnected] =
    useState(false);
  useQueryChangeListener(usbDriveStatusQuery, {
    select: ({ isAccessibilityInputConnected }) =>
      isAccessibilityInputConnected,
    onChange: (
      isAccessibilityInputConnected,
      wasAccessibilityInputConnected
    ) => {
      // @coverage-defer
      if (wasAccessibilityInputConnected && !isAccessibilityInputConnected) {
        setAccessibilityInputDisconnected(true);
      } else if (isAccessibilityInputConnected) {
        setAccessibilityInputDisconnected(false);
      }
    },
  });

  // @coverage-defer
  // Callback for PAT tutorial completion
  const onPatCalibrationComplete = useCallback(() => {
    sessionSettingsManager.setShowingPatCalibration(false);
    sessionSettingsManager.setIsPatCalibrationComplete(true);
  }, [sessionSettingsManager]);

  // Intercept PAT key presses to show tutorial if not yet calibrated.
  // Uses capture phase so it runs before the main keyboard handler.
  useEffect(() => {
    function patTutorialHandler(event: KeyboardEvent) {
      // @coverage-defer
      if (event.repeat) return;

      const isPatKey =
        event.key === Keybinding.PAT_MOVE ||
        event.key === Keybinding.PAT_SELECT;
      // @coverage-defer
      if (!isPatKey) return;

      // Show calibration if not yet calibrated and not already showing
      if (
        !sessionSettingsManager.isPatCalibrationComplete &&
        !sessionSettingsManager.showingPatCalibration
      ) {
        sessionSettingsManager.setShowingPatCalibration(true);
        // Prevent the main keyboard handler from also processing this key
        event.stopImmediatePropagation();
      }
    }

    document.addEventListener('keydown', patTutorialHandler, { capture: true });
    return () => {
      document.removeEventListener('keydown', patTutorialHandler, {
        capture: true,
      });
    };
  }, [sessionSettingsManager]);

  if (
    !(
      authStatusQuery.isSuccess &&
      configQuery.isSuccess &&
      scannerStatusQuery.isSuccess &&
      usbDriveStatusQuery.isSuccess &&
      pollsInfoQuery.isSuccess &&
      printerStatusQuery.isSuccess
    )
  ) {
    return <LoadingConfigurationScreen />;
  }

  const authStatus = authStatusQuery.data;
  const {
    electionDefinition,
    systemSettings,
    isTestMode,
    pollingPlaceId,
    isSoundMuted,
    isContinuousExportEnabled,
  } = configQuery.data;
  const scannerStatus = scannerStatusQuery.data;
  const usbDrive = usbDriveStatusQuery.data;
  const pollsInfo = pollsInfoQuery.data;
  const printerStatus = printerStatusQuery.data;
  const { pollsState } = pollsInfo;

  if (
    authStatus.status === 'logged_out' &&
    authStatus.reason === 'no_card_reader'
  ) {
    return <SetupCardReaderPage />;
  }

  if (
    authStatus.status === 'logged_out' &&
    authStatus.reason === 'card_error'
  ) {
    return <CardErrorScreen />;
  }

  if (
    authStatus.status === 'logged_out' &&
    !['no_card', 'session_expired'].includes(authStatus.reason)
  ) {
    return <InvalidCardScreen authStatus={authStatus} />;
  }

  if (
    authStatus.status === 'checking_pin' &&
    ['vendor', 'system_administrator'].includes(authStatus.user.role)
  ) {
    return (
      <UnlockMachineScreen
        auth={authStatus}
        // @coverage-defer
        checkPin={async (pin) => {
          try {
            await checkPinMutation.mutateAsync({ pin });
          } catch {
            // Handled by default query client error handling
          }
        }}
      />
    );
  }

  if (isVendorAuth(authStatus)) {
    return (
      <VendorScreen
        apiClient={apiClient}
        canUnconfigure={Boolean(electionDefinition)}
        unconfigureMachine={() => unconfigureMutation.mutateAsync()}
      />
    );
  }

  if (
    scannerStatus.state === 'calibrating_image_sensors.calibrating' ||
    scannerStatus.state === 'calibrating_image_sensors.done'
  ) {
    return <ScannerImageSensorCalibrationScreen />;
  }

  if (isSystemAdministratorAuth(authStatus)) {
    return (
      <SystemAdministratorScreen
        electionDefinition={electionDefinition}
        pollsState={pollsState}
        usbDrive={usbDrive}
      />
    );
  }

  if (
    scannerStatus.state === 'calibrating_double_feed_detection.double_sheet' ||
    scannerStatus.state === 'calibrating_double_feed_detection.single_sheet' ||
    scannerStatus.state === 'calibrating_double_feed_detection.done'
  ) {
    return <ScannerDoubleFeedCalibrationScreen />;
  }

  // @coverage-defer
  if (authStatus.status === 'checking_pin') {
    return (
      <UnlockMachineScreen
        auth={authStatus}
        checkPin={async (pin) => {
          try {
            await checkPinMutation.mutateAsync({ pin });
          } catch {
            // Handled by default query client error handling
          }
        }}
      />
    );
  }

  if (
    usbDrive.doesUsbDriveRequireCastVoteRecordSync ||
    shouldStayOnCastVoteRecordSyncRequiredScreen
  ) {
    return (
      <CastVoteRecordSyncRequiredScreen
        isAuthenticated={
          isPollWorkerAuth(authStatus) || isElectionManagerAuth(authStatus)
        }
        setShouldStayOnCastVoteRecordSyncRequiredScreen={
          setShouldStayOnCastVoteRecordSyncRequiredScreen
        }
      />
    );
  }

  if (isElectionManagerAuth(authStatus) && electionDefinition) {
    return (
      <ElectionManagerScreen
        electionDefinition={electionDefinition}
        scannerStatus={scannerStatus}
        usbDrive={usbDrive}
      />
    );
  }

  const isInternalConnectionProblem =
    scannerStatus.state === 'disconnected' || printerStatus.state === 'error';
  if (isInternalConnectionProblem) {
    return (
      <InternalConnectionProblemScreen
        isScannerConnected={scannerStatus.state !== 'disconnected'}
        printerStatus={printerStatus}
        isPollWorkerAuth={isPollWorkerAuth(authStatus)}
      />
    );
  }

  // Unconfigured machine, user has not yet attempted auth
  if (
    !electionDefinition &&
    authStatus.status === 'logged_out' &&
    authStatus.reason === 'no_card'
  ) {
    return <LoginPromptScreen />;
  }

  if (!electionDefinition) {
    return (
      <UnconfiguredElectionScreenWrapper
        isElectionManagerAuth={isElectionManagerAuth(authStatus)}
      />
    );
  }

  if (!pollingPlaceId) {
    return <UnconfiguredPollingPlaceScreen />;
  }

  if (isPollWorkerAuth(authStatus)) {
    return (
      <PollWorkerScreen
        electionDefinition={electionDefinition}
        startNewVoterSession={sessionSettingsManager.startNewSession}
      />
    );
  }

  if (
    isContinuousExportEnabled &&
    usbDrive.status !== 'mounted' &&
    pollsState !== 'polls_closed_final'
  ) {
    return (
      <InsertUsbScreen
        disableAlarm={Boolean(systemSettings.precinctScanDisableAlarms)}
        pollsState={pollsState}
      />
    );
  }

  // When no card is inserted, we're in "voter" mode
  assert(
    authStatus.status === 'logged_out' &&
      ['no_card', 'session_expired'].includes(authStatus.reason)
  );

  if (pollsState !== 'polls_open') {
    return (
      <PollsNotOpenScreen isTestMode={isTestMode} pollsState={pollsState} />
    );
  }

  if (scannerStatus.state === 'cover_open') {
    return (
      <ScannerCoverOpenScreen
        disableAlarm={Boolean(systemSettings.precinctScanDisableAlarms)}
      />
    );
  }

  if (printerStatus.state === 'cover-open') {
    return <PrinterCoverOpenScreen />;
  }

  if (accessibilityInputDisconnected) {
    return (
      <AccessibilityInputDisconnectedScreen
        disableAlarm={Boolean(systemSettings.precinctScanDisableAlarms)}
      />
    );
  }

  // Show PAT tutorial if PAT input was detected and not yet calibrated
  if (sessionSettingsManager.showingPatCalibration) {
    return (
      <PatDeviceCalibrationPage
        onSuccessfulCalibration={onPatCalibrationComplete}
        onSkipCalibration={onPatCalibrationComplete}
        ScreenWrapper={PatCalibrationScreenWrapper}
      />
    );
  }

  return (
    <PatDeviceContextProvider
      isPatDeviceConnected={sessionSettingsManager.isPatCalibrationComplete}
    >
      <VoterScreen
        electionDefinition={electionDefinition}
        systemSettings={systemSettings}
        isTestMode={isTestMode}
        isSoundMuted={isSoundMuted}
        resetSessionSettings={sessionSettingsManager.startNewSession}
      />
    </PatDeviceContextProvider>
  );
}
