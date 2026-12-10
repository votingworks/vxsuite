// @coverage-exclude-file: currently tested via apps

import React from 'react';
import {
  electionStrings,
  P,
  Font,
  styled,
  TextOnly,
  primaryBallotSubtitle,
} from '@votingworks/ui';

import { assertDefined, find } from '@votingworks/basics';
import {
  type CardlessVoterUser,
  type Election,
  getBallotStyle,
} from '@votingworks/types';
import { getPrecinctsAndSplitsForBallotStyle } from '@votingworks/utils';

export interface BallotStyleLabelProps {
  election: Election;
  voter: CardlessVoterUser;
}

export function BallotStyleLabel(props: BallotStyleLabelProps): JSX.Element {
  const { election, voter } = props;
  const { precinctId, ballotStyleId } = voter;

  const ballotStyle = assertDefined(
    getBallotStyle({ election, ballotStyleId })
  );
  const precinctOrSplit = find(
    getPrecinctsAndSplitsForBallotStyle({ election, ballotStyle }),
    ({ precinct }) => precinct.id === precinctId
  );
  const precinctOrSplitName = precinctOrSplit.split
    ? electionStrings.precinctSplitName(precinctOrSplit.split)
    : electionStrings.precinctName(precinctOrSplit.precinct);

  const primaryLabel = primaryBallotSubtitle(election, ballotStyle);

  if (!primaryLabel) {
    return (
      <P>
        <Font weight="semiBold">Ballot Style:</Font> {precinctOrSplitName}
      </P>
    );
  }

  return (
    <React.Fragment>
      <P>
        <Font weight="semiBold">Precinct:</Font> {precinctOrSplitName}
      </P>
      <P>
        <Font weight="semiBold">Ballot Style:</Font>{' '}
        <TextOnly>{primaryLabel}</TextOnly>
      </P>
    </React.Fragment>
  );
}

export const ButtonGrid = styled.div`
  display: grid;
  grid-auto-rows: 1fr;
  gap: max(${(p) => p.theme.sizes.minTouchAreaSeparationPx}px, 0.25rem);
  grid-template-columns: 1fr 1fr;

  button {
    flex-wrap: nowrap;
    white-space: nowrap;
  }

  margin-top: 0.5rem;
`;

export const VotingSession = styled.div`
  margin: 30px 0 60px;
  border: 2px solid #000;
  border-radius: 20px;
  padding: 30px 40px;

  & > *:first-child {
    margin-top: 0;
  }

  & > *:last-child {
    margin-bottom: 0;
  }
`;
