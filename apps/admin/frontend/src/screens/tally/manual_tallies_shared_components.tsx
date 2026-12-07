import type { ManualResultsVotingMethod } from '@votingworks/admin-backend';
import { assertDefined, find } from '@votingworks/basics';
import type {
  Election,
  PrecinctId,
  BallotStyleGroupId,
} from '@votingworks/types';
import { getBallotPartyLabel } from '@votingworks/ui';
import {
  getBallotStyleGroup,
  getPrecinctsAndSplitsForBallotStyle,
} from '@votingworks/utils';

const VOTING_METHOD_LABELS: Record<ManualResultsVotingMethod, string> = {
  early_voting: 'Early Voting',
  absentee: 'Absentee',
  precinct: 'Precinct',
};

export function VotingMethodLabel({
  votingMethod,
}: {
  votingMethod: ManualResultsVotingMethod;
}): string {
  return VOTING_METHOD_LABELS[votingMethod];
}

export function BallotStyleLabel({
  election,
  precinctId,
  ballotStyleGroupId,
}: {
  election: Election;
  precinctId: PrecinctId;
  ballotStyleGroupId: BallotStyleGroupId;
}): string {
  const ballotStyleGroup = assertDefined(
    getBallotStyleGroup({
      election,
      ballotStyleGroupId,
    })
  );
  const precinctOrSplit = find(
    getPrecinctsAndSplitsForBallotStyle({
      election,
      ballotStyle: ballotStyleGroup.defaultLanguageBallotStyle,
    }),
    (ps) => ps.precinct.id === precinctId
  );

  const precinctName = (precinctOrSplit.split || precinctOrSplit.precinct).name;
  const partyLabel = getBallotPartyLabel({
    election,
    ballotStyle: ballotStyleGroup,
  });

  return partyLabel ? `${precinctName} - ${partyLabel}` : precinctName;
}
