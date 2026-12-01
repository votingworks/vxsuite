// @coverage-exclude-file: tested via Mark/Mark-Scan
import React from 'react';
import styled from 'styled-components';
import {
  Caption,
  electionStrings,
  Font,
  LinkButton,
  H1,
  WithScrollButtons,
  appStrings,
  AudioOnly,
  FocusableAudio,
  PageNavigationButtonId,
  AssistiveTechInstructions,
  WithAltAudio,
} from '@votingworks/ui';

import { assert, assertDefined, find } from '@votingworks/basics';

import type {
  ElectionDefinition,
  OptionalCandidateOrderings,
  PartyId,
  PrecinctId,
  VotesDict,
} from '@votingworks/types';
import { Review, type ReviewProps } from '../components/review.tsx';
import type { ContestsWithMsEitherNeither } from '../utils/ms_either_neither_contests.ts';
import {
  type VoterHelpScreenType,
  VoterScreen,
} from '../components/voter_screen.tsx';

const ContentHeader = styled(FocusableAudio)`
  padding: 0.5rem 0.75rem 0;
`;

const PartyRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.5rem 0.75rem;
`;

export interface ReviewPageProps {
  backUrl?: string;
  contests: ContestsWithMsEitherNeither;
  electionDefinition: ElectionDefinition;
  precinctId?: PrecinctId;
  candidateOrderings: OptionalCandidateOrderings;
  printScreenUrl: string;
  returnToContest?: ReviewProps['returnToContest'];
  votes: VotesDict;
  VoterHelpScreen?: VoterHelpScreenType;
  selectedPartyId?: PartyId;
  partySelectionScreenUrl?: string;
  shouldTransliterateCandidateNames?: boolean;
}

export function ReviewPage(props: ReviewPageProps): JSX.Element {
  const {
    backUrl,
    contests,
    electionDefinition,
    precinctId,
    candidateOrderings,
    printScreenUrl,
    returnToContest,
    votes,
    VoterHelpScreen,
    selectedPartyId,
    partySelectionScreenUrl,
    shouldTransliterateCandidateNames,
  } = props;

  assert(
    typeof precinctId !== 'undefined',
    'precinctId is required to render ReviewPage'
  );
  const { election } = electionDefinition;

  const printMyBallotButton = (
    <LinkButton
      to={printScreenUrl}
      id={PageNavigationButtonId.NEXT_AFTER_CONFIRM}
      variant="primary"
      icon="Done"
    >
      {appStrings.buttonPrintBallot()}
      <AudioOnly>
        <AssistiveTechInstructions
          controllerString={appStrings.instructionsBmdConfirmPrintingBallot()}
          patDeviceString={appStrings.instructionsBmdConfirmPrintingBallotPatDevice()}
        />
      </AudioOnly>
    </LinkButton>
  );

  const backButton = backUrl ? (
    <LinkButton
      id={PageNavigationButtonId.PREVIOUS}
      icon="Previous"
      to={backUrl}
    >
      {appStrings.buttonBack()}
    </LinkButton>
  ) : undefined;

  const selectedParty = selectedPartyId
    ? find(election.parties, (p) => p.id === selectedPartyId)
    : undefined;

  return (
    <VoterScreen
      actionButtons={
        <React.Fragment>
          {backButton /* may be null */}
          {printMyBallotButton}
        </React.Fragment>
      }
      VoterHelpScreen={VoterHelpScreen}
    >
      <ContentHeader readOnLoad replayOnClick showFocusIndicator>
        <H1>{appStrings.titleBmdReviewScreen()}</H1>
        <AudioOnly>
          <AssistiveTechInstructions
            controllerString={appStrings.instructionsBmdReviewPageNavigation()}
            patDeviceString={appStrings.instructionsBmdReviewPageNavigationPatDevice()}
          />{' '}
          <AssistiveTechInstructions
            controllerString={appStrings.instructionsBmdReviewPageChangingVotes()}
            patDeviceString={appStrings.instructionsBmdReviewPageChangingVotesPatDevice()}
          />
        </AudioOnly>
      </ContentHeader>
      {selectedParty && (
        <PartyRow>
          <div>
            <Caption>{appStrings.labelParty()}</Caption>
            <div>
              <Font weight="bold">
                {electionStrings.partyFullName(selectedParty)}
              </Font>
            </div>
          </div>
          <LinkButton icon="Edit" to={assertDefined(partySelectionScreenUrl)}>
            <WithAltAudio
              audioText={
                <React.Fragment>
                  {appStrings.labelParty()}:
                  {electionStrings.partyFullName(selectedParty)}.
                  <AssistiveTechInstructions
                    controllerString={appStrings.buttonBmdReviewPartyAction()}
                    patDeviceString={appStrings.buttonBmdReviewPartyActionPatDevice()}
                  />
                </React.Fragment>
              }
            >
              {appStrings.buttonChangeParty()}
            </WithAltAudio>
          </LinkButton>
        </PartyRow>
      )}
      <WithScrollButtons>
        <Review
          election={election}
          contests={contests}
          precinctId={precinctId}
          votes={votes}
          returnToContest={returnToContest}
          candidateOrderings={candidateOrderings}
          shouldTransliterateCandidateNames={shouldTransliterateCandidateNames}
        />
      </WithScrollButtons>
    </VoterScreen>
  );
}
