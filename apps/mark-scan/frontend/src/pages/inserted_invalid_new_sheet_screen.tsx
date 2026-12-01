import { assertDefined } from '@votingworks/basics';
import type { PageInterpretationType } from '@votingworks/types';

import * as api from '../api.ts';
import { InsertedWrongElectionBallotScreen } from './inserted_wrong_election_ballot_screen.tsx';
import { InsertedWrongPrecinctBallotScreen } from './inserted_wrong_precinct_ballot_screen.tsx';
import { InsertedWrongTestModeBallotScreen } from './inserted_wrong_test_mode_ballot_screen.tsx';
import { InsertedUnreadableBallotScreen } from './inserted_unreadable_ballot_screen.tsx';
import { InsertedBlankSheetInsteadOfBallotScreen } from './inserted_blank_sheet_instead_of_ballot_screen.tsx';

const SCREENS: Readonly<
  Record<PageInterpretationType, JSX.Element | undefined>
> = {
  // Not currently reachable in practice - HMPBs are interpreted as `BlankPage`s
  // in VxMarkScan, and a successful BMD interpretation should not reach this
  // invalid-sheet screen:
  InterpretedHmpbPage: <InsertedUnreadableBallotScreen />,
  InterpretedBmdPage: <InsertedUnreadableBallotScreen />,

  BlankPage: <InsertedBlankSheetInsteadOfBallotScreen />,
  InvalidBallotHashPage: <InsertedWrongElectionBallotScreen />,
  InvalidTestModePage: <InsertedWrongTestModeBallotScreen />,
  InvalidPrecinctPage: <InsertedWrongPrecinctBallotScreen />,
  UnreadablePage: <InsertedUnreadableBallotScreen />,
};

export function InsertedInvalidNewSheetScreen(): React.ReactNode {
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
