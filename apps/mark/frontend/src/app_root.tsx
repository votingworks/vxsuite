import React, { useCallback, useEffect, useReducer, useRef } from 'react';
import {
  type OptionalVote,
  type VotesDict,
  getBallotStyle,
  getContests,
  type ContestId,
  isCombinedBallotPrimary,
  type PartyId,
  type PrecinctId,
  type BallotStyleId,
  InsertedSmartCardAuth,
  type PrinterStatus,
  type PrintJobId,
  type BallotStyle,
} from '@votingworks/types';

import { useHistory } from 'react-router-dom';
import {
  isElectionManagerAuth,
  isCardlessVoterAuth,
  isPollWorkerAuth,
  isSystemAdministratorAuth,
  isVendorAuth,
} from '@votingworks/utils';

import {
  SetupCardReaderPage,
  UnlockMachineScreen,
  VoterSettingsManagerContext,
  useAudioControls,
  useLanguageControls,
  InvalidCardScreen,
  VendorScreen,
  handleKeyboardEvent,
  PatDeviceContextProvider,
  PatDeviceCalibrationPage,
  Keybinding,
  getBlockingPrinterStateReason,
  isPrinterTonerLow,
} from '@votingworks/ui';

import { assert, assertDefined, throwIllegalValue } from '@votingworks/basics';
import {
  mergeMsEitherNeitherContests,
  CastBallotPage,
  useSessionSettingsManager,
  useBallotStyleManager,
  VoterScreen,
  InsertCardScreen,
  UnconfiguredPollingPlaceScreen,
} from '@votingworks/mark-flow-ui';
import type { ElectionState } from '@votingworks/mark-backend';
import {
  checkPin,
  endCardlessVoterSession,
  getAuthStatus,
  getElectionRecord,
  getMachineConfig,
  getUsbDriveStatus,
  getElectionState,
  setPollsState,
  startCardlessVoterSession,
  unconfigureMachine,
  updateCardlessVoterBallotStyle,
  getPrinterStatus,
  getAccessibleControllerConnected,
  useApiClient,
  getPatInputConnected,
  getCandidateOrderings,
} from './api.ts';

import { Ballot } from './components/ballot.tsx';
import { AccessibleControllerHelp } from './components/accessible_controller_help.tsx';
import * as GLOBALS from './config/globals.ts';
import { BallotContext } from './contexts/ballot_context.ts';
import { AdminScreen } from './pages/admin_screen.tsx';
import { PollWorkerScreen } from './pages/poll_worker_screen.tsx';
import { SetupPrinterPage } from './pages/setup_printer_page.tsx';
import { PrinterBlockedPage } from './pages/printer_blocked_page.tsx';
import { UnconfiguredScreen } from './pages/unconfigured_screen.tsx';
import { SystemAdministratorScreen } from './pages/system_administrator_screen.tsx';
import { UnconfiguredElectionScreenWrapper } from './pages/unconfigured_election_screen_wrapper.tsx';
import { InternalConnectionProblemScreen } from './pages/internal_connection_problem_screen.tsx';
import type { BallotContextInterface } from './config/types.ts';

export interface VotingState {
  votes?: VotesDict;
  // Only set for combined ballot primary elections; see BallotContextInterface.
  selectedPartyId?: PartyId;
  showPostVotingInstructions?: boolean;
  showingPatCalibration?: boolean;
  isPatCalibrationComplete?: boolean;
  printJobId?: PrintJobId;
}

export const blankBallotVotes: VotesDict = {};

export const initialElectionState: Readonly<ElectionState> = {
  ballotsPrintedCount: 0,
  isTestMode: true,
  isTestModeAvailable: true,
  pollsState: 'polls_closed_initial',
};

const initialVotingState: Readonly<VotingState> = {
  votes: undefined,
  selectedPartyId: undefined,
  showPostVotingInstructions: undefined,
  showingPatCalibration: undefined,
  isPatCalibrationComplete: undefined,
  printJobId: undefined,
};

// Sets State. All side effects done outside: storage, fetching, etc
type VotingAction =
  | { type: 'unconfigure' }
  | { type: 'updateVote'; contestId: ContestId; vote: OptionalVote }
  | { type: 'resetBallot'; showPostVotingInstructions?: boolean }
  | { type: 'selectParty'; partyId: PartyId }
  | { type: 'showPatCalibration' }
  | { type: 'completePatCalibration' }
  | { type: 'setPrintJobId'; printJobId: PrintJobId };

function votingStateReducer(
  state: VotingState,
  action: VotingAction
): VotingState {
  switch (action.type) {
    case 'unconfigure':
      return {
        ...state,
        ...initialVotingState,
      };
    case 'updateVote': {
      return {
        ...state,
        votes: {
          ...(state.votes ?? {}),
          [action.contestId]: action.vote,
        },
      };
    }
    case 'resetBallot':
      return {
        ...state,
        ...initialVotingState,
        showPostVotingInstructions: action.showPostVotingInstructions,
      };
    case 'selectParty':
      return {
        ...state,
        selectedPartyId: action.partyId,
        // Clear votes on party change to prevent crossover voting
        votes: {},
      };
    case 'showPatCalibration':
      return {
        ...state,
        showingPatCalibration: true,
      };
    case 'completePatCalibration':
      return {
        ...state,
        showingPatCalibration: false,
        isPatCalibrationComplete: true,
      };
    case 'setPrintJobId':
      return { ...state, printJobId: action.printJobId };
    default: {
      throwIllegalValue(action);
    }
  }
}

export function AppRoot(): JSX.Element | null {
  const PostVotingInstructionsTimeout = useRef(0);
  const [votingState, dispatchVotingState] = useReducer(
    votingStateReducer,
    initialVotingState
  );
  const {
    showPostVotingInstructions,
    votes,
    selectedPartyId,
    showingPatCalibration,
    isPatCalibrationComplete,
    printJobId,
  } = votingState;

  const history = useHistory();

  const voterSettingsManager = React.useContext(VoterSettingsManagerContext);
  const { reset: resetAudioSettings } = useAudioControls();
  const { reset: resetLanguage } = useLanguageControls();

  const apiClient = useApiClient();

  const machineConfigQuery = getMachineConfig.useQuery();

  const printerStatusQuery = getPrinterStatus.useQuery();
  const printerStatus: PrinterStatus = printerStatusQuery.isSuccess
    ? printerStatusQuery.data
    : { connected: false };
  const hasPrinterAttached = printerStatus.connected;
  const blockingPrinterStateReason =
    getBlockingPrinterStateReason(printerStatus);
  const usbDriveStatusQuery = getUsbDriveStatus.useQuery();
  const authStatusQuery = getAuthStatus.useQuery();
  const authStatus = authStatusQuery.isSuccess
    ? authStatusQuery.data
    : InsertedSmartCardAuth.DEFAULT_AUTH_STATUS;
  const accessibleControllerConnectedQuery =
    getAccessibleControllerConnected.useQuery();
  const accessibleControllerConnected = Boolean(
    accessibleControllerConnectedQuery.data
  );
  const patInputConnectedQuery = getPatInputConnected.useQuery();
  const patInputConnected = Boolean(patInputConnectedQuery.data);

  const checkPinMutation = checkPin.useMutation();
  const startCardlessVoterSessionMutation =
    startCardlessVoterSession.useMutation();
  const startCardlessVoterSessionMutate =
    startCardlessVoterSessionMutation.mutate;
  const endCardlessVoterSessionMutation = endCardlessVoterSession.useMutation();
  const endCardlessVoterSessionMutate = endCardlessVoterSessionMutation.mutate;
  const endCardlessVoterSessionMutateAsync =
    endCardlessVoterSessionMutation.mutateAsync;
  const unconfigureMachineMutation = unconfigureMachine.useMutation();
  const unconfigureMachineMutateAsync = unconfigureMachineMutation.mutateAsync;
  const setPollsStateMutation = setPollsState.useMutation();
  const setPollsStateMutateAsync = setPollsStateMutation.mutateAsync;

  const getElectionRecordQuery = getElectionRecord.useQuery();
  const { electionDefinition, electionPackageHash } =
    getElectionRecordQuery.data ?? {};

  const electionStateQuery = getElectionState.useQuery();
  const {
    pollingPlaceId,
    ballotsPrintedCount,
    isTestMode,
    isTestModeAvailable,
    pollsState,
  } = electionStateQuery.isSuccess
    ? electionStateQuery.data
    : initialElectionState;

  const precinctId = isCardlessVoterAuth(authStatus)
    ? authStatus.user.precinctId
    : undefined;
  const ballotStyleId = isCardlessVoterAuth(authStatus)
    ? authStatus.user.ballotStyleId
    : undefined;
  const ballotStyle =
    electionDefinition?.election && ballotStyleId
      ? getBallotStyle({
          ballotStyleId,
          election: electionDefinition.election,
        })
      : undefined;
  const contests =
    electionDefinition?.election && ballotStyle
      ? mergeMsEitherNeitherContests(
          getContests({
            election: electionDefinition.election,
            ballotStyle,
          })
        )
          // For combined ballot primaries, show only partisan contests for the party
          // selected by the user + nonpartisan contests.
          .filter((contest) => {
            if (isCombinedBallotPrimary(electionDefinition.election)) {
              // If the voter hasn't selected a party yet (e.g. on the start
              // screen), default to a random party so the contest count
              // matches.
              const partyId =
                // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
                selectedPartyId ?? electionDefinition.election.parties[0]!.id;
              return contest.type === 'candidate'
                ? !contest.partyId || contest.partyId === partyId
                : true;
            }
            return true;
          })
      : [];

  const selectParty = useCallback((partyId: PartyId) => {
    dispatchVotingState({ type: 'selectParty', partyId });
  }, []);

  const { onSessionEnd } = useSessionSettingsManager({ authStatus });

  const resetBallot = useCallback(
    (newShowPostVotingInstructions?: boolean) => {
      dispatchVotingState({
        type: 'resetBallot',
        showPostVotingInstructions: newShowPostVotingInstructions,
      });
      history.push('/');

      if (!newShowPostVotingInstructions) {
        // [VVSG 2.0 7.1-A] Reset to default settings when voter is done marking
        // their ballot:
        voterSettingsManager.resetThemes();
        resetAudioSettings();
        resetLanguage();
      }

      onSessionEnd();
    },
    [
      history,
      voterSettingsManager,
      resetAudioSettings,
      resetLanguage,
      onSessionEnd,
    ]
  );

  const setPrintJobId = useCallback((newPrintJobId: PrintJobId) => {
    dispatchVotingState({ type: 'setPrintJobId', printJobId: newPrintJobId });
  }, []);

  const hidePostVotingInstructions = useCallback(() => {
    clearTimeout(PostVotingInstructionsTimeout.current);
    endCardlessVoterSessionMutate(undefined, {
      onSuccess() {
        resetBallot();
      },
    });
  }, [endCardlessVoterSessionMutate, resetBallot]);

  // Hide Verify and Scan Instructions
  useEffect(() => {
    if (showPostVotingInstructions) {
      PostVotingInstructionsTimeout.current = window.setTimeout(
        hidePostVotingInstructions,
        GLOBALS.BALLOT_INSTRUCTIONS_TIMEOUT_SECONDS * 1000
      );
    }
    return () => {
      clearTimeout(PostVotingInstructionsTimeout.current);
    };
    /* We don't include hidePostVotingInstructions because it is updated
     * frequently due to its dependency on auth, which causes this effect to
     * run/cleanup,clearing the timeout.
     */
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [showPostVotingInstructions]);

  const unconfigure = useCallback(async () => {
    await unconfigureMachineMutateAsync();
    dispatchVotingState({ type: 'unconfigure' });
    history.push('/');
  }, [history, unconfigureMachineMutateAsync]);

  const updateVote = useCallback((contestId: ContestId, vote: OptionalVote) => {
    dispatchVotingState({ type: 'updateVote', contestId, vote });
  }, []);

  const resetPollsToPaused = useCallback(async () => {
    try {
      await setPollsStateMutateAsync({
        pollsState: 'polls_paused',
      });
    } catch {
      // Handled by default query client error handling
    }
  }, [setPollsStateMutateAsync]);

  const activateCardlessBallot = useCallback(
    (sessionPrecinctId: PrecinctId, sessionBallotStyleId: BallotStyleId) => {
      assert(isPollWorkerAuth(authStatus));
      startCardlessVoterSessionMutate(
        {
          ballotStyleId: sessionBallotStyleId,
          precinctId: sessionPrecinctId,
        },
        {
          onSuccess() {
            resetBallot();
          },
        }
      );
    },
    [authStatus, resetBallot, startCardlessVoterSessionMutate]
  );

  const resetCardlessBallot = useCallback(() => {
    assert(isPollWorkerAuth(authStatus));
    endCardlessVoterSessionMutate(undefined, {
      onSuccess() {
        history.push('/');
      },
    });
  }, [authStatus, endCardlessVoterSessionMutate, history]);

  useEffect(() => {
    function resetBallotOnLogout() {
      if (!electionStateQuery.isSuccess) return;
      if (
        authStatus.status === 'logged_out' &&
        (authStatus.reason === 'no_card' ||
          authStatus.reason === 'session_expired')
      ) {
        resetBallot();
      }
    }
    resetBallotOnLogout();
  }, [authStatus, resetBallot, electionStateQuery.isSuccess]);

  const endVoterSession = useCallback(async () => {
    try {
      await endCardlessVoterSessionMutateAsync();
    } catch {
      // Handled by default query client error handling
    }
  }, [endCardlessVoterSessionMutateAsync]);

  // Callback for PAT tutorial completion
  const onPatCalibrationComplete = useCallback(() => {
    dispatchVotingState({ type: 'completePatCalibration' });
  }, []);

  // Intercept PAT key presses to show tutorial if not yet calibrated.
  // Uses capture phase so it runs before the main keyboard handler.
  useEffect(() => {
    function patTutorialHandler(event: KeyboardEvent) {
      // @coverage-exclude
      if (event.repeat) return;

      const isPatKey =
        event.key === Keybinding.PAT_MOVE ||
        event.key === Keybinding.PAT_SELECT;

      if (!isPatKey) return;

      // Show calibration if during voter session, not yet calibrated, and not already showing
      if (
        isCardlessVoterAuth(authStatus) &&
        !isPatCalibrationComplete &&
        !showingPatCalibration
      ) {
        dispatchVotingState({ type: 'showPatCalibration' });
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
  }, [authStatus, isPatCalibrationComplete, showingPatCalibration]);

  // Handle Keyboard Input for accessible navigation
  useEffect(() => {
    document.documentElement.setAttribute(
      'data-useragent',
      navigator.userAgent
    );

    document.addEventListener('keydown', handleKeyboardEvent);
    return () => {
      document.removeEventListener('keydown', handleKeyboardEvent);
    };
  }, []);

  useBallotStyleManager({
    currentBallotStyleId: ballotStyleId,
    electionDefinition,
    updateCardlessVoterBallotStyle:
      updateCardlessVoterBallotStyle.useMutation().mutate,
  });

  if (
    !machineConfigQuery.isSuccess ||
    !authStatusQuery.isSuccess ||
    !usbDriveStatusQuery.isSuccess ||
    !printerStatusQuery.isSuccess ||
    !accessibleControllerConnectedQuery.isSuccess
  ) {
    return null;
  }
  const usbDriveStatus = usbDriveStatusQuery.data;
  const machineConfig = machineConfigQuery.data;

  if (
    authStatus.status === 'logged_out' &&
    authStatus.reason === 'no_card_reader'
  ) {
    return <SetupCardReaderPage />;
  }
  if (
    authStatus.status === 'logged_out' &&
    !['no_card', 'session_expired'].includes(authStatus.reason)
  ) {
    return (
      <InvalidCardScreen
        reasonAndContext={authStatus}
        recommendedAction="Remove the card to continue."
      />
    );
  }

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

  if (isVendorAuth(authStatus)) {
    return (
      <VendorScreen
        apiClient={apiClient}
        canUnconfigure={Boolean(electionDefinition)}
        unconfigureMachine={unconfigure}
      />
    );
  }

  if (isSystemAdministratorAuth(authStatus)) {
    return (
      <SystemAdministratorScreen
        unconfigureMachine={unconfigure}
        isMachineConfigured={Boolean(electionDefinition)}
        resetPollsToPaused={
          pollsState === 'polls_closed_final' ? resetPollsToPaused : undefined
        }
        machineConfig={machineConfig}
        electionDefinition={electionDefinition}
        electionPackageHash={electionPackageHash}
        usbDriveStatus={usbDriveStatus}
        pollingPlaceId={pollingPlaceId}
      />
    );
  }

  if (!patInputConnected || !accessibleControllerConnected) {
    return (
      <InternalConnectionProblemScreen
        // Not blocking on a missing barcode reader for now since that component is non-essential
        // and we wouldn't want a failure of it to prevent voting
        missingPatInput={!patInputConnected}
        missingAccessibleController={!accessibleControllerConnected}
        isPollWorkerAuth={isPollWorkerAuth(authStatus)}
      />
    );
  }

  if (isElectionManagerAuth(authStatus)) {
    if (!electionDefinition) {
      return <UnconfiguredElectionScreenWrapper />;
    }

    return (
      <AdminScreen
        ballotsPrintedCount={ballotsPrintedCount}
        electionDefinition={electionDefinition}
        electionPackageHash={assertDefined(electionPackageHash)}
        isTestMode={isTestMode}
        isTestModeAvailable={isTestModeAvailable}
        unconfigure={unconfigure}
        machineConfig={machineConfig}
        pollingPlaceId={pollingPlaceId}
        pollsState={pollsState}
        usbDriveStatus={usbDriveStatus}
      />
    );
  }

  if (electionDefinition) {
    if (!pollingPlaceId) {
      return (
        <UnconfiguredPollingPlaceScreen
          electionDefinition={electionDefinition}
          electionPackageHash={assertDefined(electionPackageHash)}
        />
      );
    }

    if (!hasPrinterAttached && pollsState !== 'polls_closed_final') {
      return (
        <SetupPrinterPage
          isPollWorkerAuth={isPollWorkerAuth(authStatus)}
          isCardlessVoterAuth={isCardlessVoterAuth(authStatus)}
          pollsState={pollsState}
        />
      );
    }

    if (blockingPrinterStateReason && pollsState !== 'polls_closed_final') {
      return (
        <PrinterBlockedPage
          blockingStateReason={blockingPrinterStateReason}
          isCardlessVoterAuth={isCardlessVoterAuth(authStatus)}
        />
      );
    }

    if (isPollWorkerAuth(authStatus)) {
      return (
        <PollWorkerScreen
          pollWorkerAuth={authStatus}
          activateCardlessVoterSession={activateCardlessBallot}
          resetCardlessVoterSession={resetCardlessBallot}
          pollingPlaceId={pollingPlaceId}
          electionDefinition={electionDefinition}
          electionPackageHash={assertDefined(electionPackageHash)}
          isLiveMode={!isTestMode}
          pollsState={pollsState}
          ballotsPrintedCount={ballotsPrintedCount}
          machineConfig={machineConfig}
          hasVotes={!!votes}
        />
      );
    }
    if (pollsState === 'polls_open' && showPostVotingInstructions) {
      return (
        <CastBallotPage
          hidePostVotingInstructions={hidePostVotingInstructions}
        />
      );
    }
    if (pollsState === 'polls_open') {
      if (isCardlessVoterAuth(authStatus)) {
        // Show PAT tutorial if PAT input was detected and not yet calibrated
        if (showingPatCalibration) {
          return (
            <PatDeviceCalibrationPage
              onSuccessfulCalibration={onPatCalibrationComplete}
              onSkipCalibration={onPatCalibrationComplete}
              ScreenWrapper={VoterScreen}
            />
          );
        }

        return (
          <VoterFlow
            machineConfig={machineConfig}
            precinctId={precinctId}
            ballotStyle={assertDefined(
              ballotStyle,
              'ballot style expected when voter auth is active'
            )}
            ballotStyleId={ballotStyleId}
            contests={contests}
            electionDefinition={electionDefinition}
            isCardlessVoter={isCardlessVoterAuth(authStatus)}
            isLiveMode={!isTestMode}
            endVoterSession={endVoterSession}
            resetBallot={resetBallot}
            selectedPartyId={selectedPartyId}
            selectParty={selectParty}
            printJobId={printJobId}
            setPrintJobId={setPrintJobId}
            updateVote={updateVote}
            votes={votes ?? blankBallotVotes}
            isPatDeviceConnected={Boolean(isPatCalibrationComplete)}
          />
        );
      }
    }

    return (
      <InsertCardScreen
        electionDefinition={electionDefinition}
        electionPackageHash={assertDefined(electionPackageHash)}
        isLiveMode={!isTestMode}
        isPrinterTonerLow={isPrinterTonerLow(printerStatus)}
        pollingPlaceId={pollingPlaceId}
        pollsState={pollsState}
      />
    );
  }
  return <UnconfiguredScreen />;
}

type VoterFlowProps = Omit<BallotContextInterface, 'candidateOrderings'> & {
  ballotStyle: BallotStyle;
  isPatDeviceConnected: boolean;
};

function VoterFlow(props: VoterFlowProps): React.ReactNode {
  const { ballotStyle, isPatDeviceConnected, ...rest } = props;

  const candidateOrderings = getCandidateOrderings.useQuery(ballotStyle);

  if (!candidateOrderings.isSuccess) {
    return null;
  }

  return (
    <AccessibleControllerHelp>
      <BallotContext.Provider
        value={{ candidateOrderings: candidateOrderings.data, ...rest }}
      >
        <PatDeviceContextProvider isPatDeviceConnected={isPatDeviceConnected}>
          <Ballot />
        </PatDeviceContextProvider>
      </BallotContext.Provider>
    </AccessibleControllerHelp>
  );
}
