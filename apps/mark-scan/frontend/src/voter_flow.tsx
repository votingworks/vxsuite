import type React from 'react';
import type {
  ContestsWithMsEitherNeither,
  MachineConfig,
  UpdateVoteFunction,
} from '@votingworks/mark-flow-ui';
import type {
  BallotStyleId,
  ElectionDefinition,
  PartyId,
  PrecinctId,
  VotesDict,
  BallotStyle,
} from '@votingworks/types';
import type { SimpleServerStatus } from '@votingworks/mark-scan-backend';
import {
  MarkScanControllerSandbox,
  PatDeviceContextProvider,
  useAccessibleControllerHelpTrigger,
} from '@votingworks/ui';
import { Ballot } from './components/ballot.tsx';
import { ValidateBallotPage } from './pages/validate_ballot_page.tsx';
import { BallotContext } from './contexts/ballot_context.ts';
import * as api from './api.ts';
import { PatDeviceCalibrationPageWrapper } from './pages/pat_device_calibration_page_wrapper.tsx';
import {
  BallotReinsertionFlow,
  isBallotReinsertionState,
} from './ballot_reinsertion_flow.tsx';

export interface VoterFlowProps {
  contests: ContestsWithMsEitherNeither;
  electionDefinition: ElectionDefinition;
  machineConfig: MachineConfig;
  precinctId?: PrecinctId;
  ballotStyleId?: BallotStyleId;
  ballotStyle: BallotStyle;
  isLiveMode: boolean;
  updateVote: UpdateVoteFunction;
  resetBallot: (showPostVotingInstructions?: boolean) => void;
  endVoterSession: () => Promise<void>;
  stateMachineState: SimpleServerStatus;
  votes: VotesDict;
  selectedPartyId?: PartyId;
  selectParty: (partyId: PartyId) => void;
}

export function VoterFlow(props: VoterFlowProps): React.ReactNode {
  const { ballotStyle, resetBallot, stateMachineState, ...rest } = props;

  const candidateOrderings = api.getCandidateOrderings.useQuery(ballotStyle);
  const isPathDeviceConnected =
    api.getIsPatDeviceConnected.useQuery().data || false;

  const { shouldShowControllerSandbox } = useAccessibleControllerHelpTrigger();

  if (!candidateOrderings.isSuccess) {
    return null;
  }

  if (stateMachineState === 'pat_device_connected') {
    return <PatDeviceCalibrationPageWrapper />;
  }

  if (shouldShowControllerSandbox) {
    return <MarkScanControllerSandbox />;
  }

  let ballotContextProviderChild = <Ballot />;

  // Pages that condition on state machine state aren't nested under Ballot because Ballot uses
  // frontend browser routing for flow control and is completely independent of the state machine.
  // We still want to nest some pages that condition on the state machine under BallotContext so we render them here.
  if (stateMachineState === 'presenting_ballot') {
    ballotContextProviderChild = <ValidateBallotPage />;
  }

  if (isBallotReinsertionState(stateMachineState)) {
    return <BallotReinsertionFlow stateMachineState={stateMachineState} />;
  }

  return (
    <BallotContext.Provider
      value={{
        ...rest,
        candidateOrderings: candidateOrderings.data,
        isCardlessVoter: true,
        resetBallot,
      }}
    >
      <PatDeviceContextProvider isPatDeviceConnected={isPathDeviceConnected}>
        {ballotContextProviderChild}
      </PatDeviceContextProvider>
    </BallotContext.Provider>
  );
}
