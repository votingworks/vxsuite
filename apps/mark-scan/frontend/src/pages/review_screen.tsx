import { useContext } from 'react';

import { ReviewPage } from '@votingworks/mark-flow-ui';
import { useHistory, useLocation } from 'react-router-dom';
import { assertDefined } from '@votingworks/basics';

import { getSystemSettings } from '../api.ts';
import { BallotContext } from '../contexts/ballot_context.ts';
import { useVoterHelpScreen } from './use_voter_help_screen.tsx';

export function ReviewScreen(): JSX.Element {
  const history = useHistory();
  const location = useLocation();
  const {
    candidateOrderings,
    contests,
    electionDefinition,
    precinctId,
    selectedPartyId,
    votes,
  } = useContext(BallotContext);
  const systemSettingsQuery = getSystemSettings.useQuery();
  const shouldTransliterateCandidateNames = Boolean(
    systemSettingsQuery.data?.shouldTransliterateCandidateNames
  );
  const VoterHelpScreen = useVoterHelpScreen('PrePrintReviewScreen');

  const searchParams = new URLSearchParams(location.search);
  const fromContest = searchParams.get('fromContest');
  const isViewAllMode = !!fromContest;
  const backUrl = fromContest ? `/contests/${fromContest}` : undefined;
  const partySelectionScreenUrl = selectedPartyId
    ? `/party-selection${!isViewAllMode ? '#review' : ''}`
    : undefined;

  return (
    <ReviewPage
      backUrl={backUrl}
      contests={contests}
      electionDefinition={assertDefined(electionDefinition)}
      precinctId={precinctId}
      candidateOrderings={candidateOrderings}
      printScreenUrl="/print"
      returnToContest={(contestId) => {
        const contestIndex = contests.findIndex(({ id }) => id === contestId);
        history.push(
          // @coverage-defer
          isViewAllMode
            ? `/contests/${contestIndex}`
            : `/contests/${contestIndex}#review`
        );
      }}
      votes={votes}
      selectedPartyId={selectedPartyId}
      shouldTransliterateCandidateNames={shouldTransliterateCandidateNames}
      partySelectionScreenUrl={partySelectionScreenUrl}
      VoterHelpScreen={VoterHelpScreen}
    />
  );
}
