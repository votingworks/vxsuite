import React from 'react';

import { ContestPage, useIsReviewMode } from '@votingworks/mark-flow-ui';
import type { ContestId } from '@votingworks/types';

import { AccessibilityMode } from '@votingworks/ui';
import * as api from '../api.ts';
import { BallotContext } from '../contexts/ballot_context.ts';
import { useVoterHelpScreen } from './use_voter_help_screen.tsx';

/**
 * A cap to ensure that the summary ballot QR code remains readable
 */
const NUM_WRITE_IN_CHARACTERS_ALLOWED_ACROSS_CONTESTS = 60;

function getContestUrl(contestIndex: number) {
  return `/contests/${contestIndex}`;
}

function getReviewPageUrl(contestId?: ContestId) {
  if (contestId) {
    return `/review#contest-${contestId}`;
  }

  return '/review';
}

export function ContestScreen(): JSX.Element {
  const {
    candidateOrderings,
    contests,
    electionDefinition,
    precinctId,
    selectedPartyId,
    updateVote,
    votes,
  } = React.useContext(BallotContext);
  const isReviewMode = useIsReviewMode();
  const VoterHelpScreen = useVoterHelpScreen(
    isReviewMode ? 'ContestReviewScreen' : 'ContestScreen'
  );

  const isPatDeviceConnected = Boolean(
    api.getIsPatDeviceConnected.useQuery().data
  );
  const systemSettingsQuery = api.getSystemSettings.useQuery();
  const shouldTransliterateCandidateNames = Boolean(
    systemSettingsQuery.data?.shouldTransliterateCandidateNames
  );

  // In combined ballot primaries, Back from the first contest returns to party selection so the
  // voter can change their party. `selectedPartyId` being set implies the
  // voter came from the party selection screen.
  function getStartPageUrl() {
    return selectedPartyId ? '/party-selection' : '/';
  }

  return (
    <ContestPage
      candidateOrderings={candidateOrderings}
      contests={contests}
      electionDefinition={electionDefinition}
      getContestUrl={getContestUrl}
      getReviewPageUrl={getReviewPageUrl}
      getStartPageUrl={getStartPageUrl}
      isPatDeviceConnected={isPatDeviceConnected}
      precinctId={precinctId}
      updateVote={updateVote}
      votes={votes}
      shouldTransliterateCandidateNames={shouldTransliterateCandidateNames}
      accessibilityMode={
        // Simultaneous PAT and controller usage is not supported
        isPatDeviceConnected
          ? AccessibilityMode.SWITCH_SCANNING
          : AccessibilityMode.ATI_CONTROLLER
      }
      numWriteInCharactersAllowedAcrossContests={
        NUM_WRITE_IN_CHARACTERS_ALLOWED_ACROSS_CONTESTS
      }
      VoterHelpScreen={VoterHelpScreen}
    />
  );
}
