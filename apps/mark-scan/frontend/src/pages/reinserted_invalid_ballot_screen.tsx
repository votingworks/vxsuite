import type React from 'react';

import { assertDefined } from '@votingworks/basics';
import type { PageInterpretationType } from '@votingworks/types';

import * as api from '../api.ts';
import { ReinsertedNonBallotScreen } from './reinserted_non_ballot_screen.tsx';
import { ReinsertedWrongElectionBallotScreen } from './reinserted_wrong_election_ballot_screen.tsx';
import { ReinsertedWrongTestModeBallotScreen } from './reinserted_wrong_test_mode_ballot_screen.tsx';
import { ReinsertedWrongPrecinctBallotScreen } from './reinserted_wrong_precinct_ballot_screen.tsx';

const SCREENS: Readonly<
  Record<PageInterpretationType, JSX.Element | undefined>
> = {
  BlankPage: <ReinsertedNonBallotScreen />,
  InterpretedHmpbPage: <ReinsertedNonBallotScreen />,
  InterpretedBmdPage: <ReinsertedNonBallotScreen />,
  InvalidBallotHashPage: <ReinsertedWrongElectionBallotScreen />,
  InvalidPrecinctPage: <ReinsertedWrongPrecinctBallotScreen />,
  InvalidTestModePage: <ReinsertedWrongTestModeBallotScreen />,
  UnreadablePage: <ReinsertedNonBallotScreen />,
};

export function ReinsertedInvalidBallotScreen(): React.ReactNode {
  const interpretationQuery = api.getInterpretation.useQuery();

  if (!interpretationQuery.isSuccess) {
    return null;
  }

  const interpretationType = assertDefined(interpretationQuery.data).type;
  const screen = assertDefined(
    SCREENS[interpretationType],
    `unexpected interpretation type: ${interpretationType}`
  );

  return screen;
}
