import React, { useMemo } from 'react';
import type {
  CandidateVote,
  Election,
  OptionalCandidateOrderings,
  OptionalYesNoVote,
  StraightPartyVote,
  VotesDict,
} from '@votingworks/types';
import { AccessibilityMode } from '@votingworks/ui';
import { selectedStraightPartyId } from '@votingworks/utils';
import { CandidateContest } from './candidate_contest.tsx';
import { MsEitherNeitherContest } from './ms_either_neither_contest.tsx';
import { YesNoContest } from './yes_no_contest.tsx';
import type { ContestsWithMsEitherNeither } from '../utils/ms_either_neither_contests.ts';
import type { UpdateVoteFunction } from '../config/types.ts';
import { StraightPartyContest } from './straight_party_contest.tsx';

export interface ContestProps {
  /**
   * Candidate orderings for the voter's ballot style.
   */
  candidateOrderings: OptionalCandidateOrderings;

  /**
   * The election the contest belongs to.
   */
  election: Election;

  /**
   * The contest to display.
   */
  contest: ContestsWithMsEitherNeither[number];

  onOpenWriteInKeyboard?: () => void;
  onCloseWriteInKeyboard?: () => void;

  /**
   * All votes by the voter.
   */
  votes: VotesDict;

  /**
   * Updates the votes for the contest.
   */
  updateVote: UpdateVoteFunction;

  /**
   * Whether the on-screen write-in keyboard should use scan panels
   * for assistive technology input switches or support 2-dimensional navigation
   * for ATI controllers with directional buttons.
   */
  accessibilityMode?: AccessibilityMode;

  numWriteInCharactersAllowedAcrossContests?: number;

  isReviewMode?: boolean;

  shouldTransliterateCandidateNames?: boolean;
}

function countNumWriteInCharactersUsedAcrossContests(votes: VotesDict): number {
  return Object.values(votes)
    .flat()
    .filter((vote) => vote !== undefined && typeof vote !== 'string')
    .map((vote) => (vote.isWriteIn ? vote.name.length : 0))
    .reduce((acc, n) => acc + n, 0);
}

export function Contest({
  candidateOrderings,
  election,
  contest,
  votes,
  updateVote,
  accessibilityMode = AccessibilityMode.ATI_CONTROLLER,
  onOpenWriteInKeyboard,
  onCloseWriteInKeyboard,
  numWriteInCharactersAllowedAcrossContests = Infinity,
  isReviewMode,
  shouldTransliterateCandidateNames,
}: ContestProps): JSX.Element {
  const vote = votes[contest.id];
  const numWriteInCharactersUsedAcrossContests = useMemo(
    () => countNumWriteInCharactersUsedAcrossContests(votes),
    [votes]
  );

  return (
    <React.Fragment>
      {contest.type === 'candidate' && (
        <CandidateContest
          aria-live="assertive"
          orderings={candidateOrderings}
          election={election}
          contest={contest}
          vote={(vote ?? []) as CandidateVote}
          updateVote={updateVote}
          accessibilityMode={accessibilityMode}
          onOpenWriteInKeyboard={onOpenWriteInKeyboard}
          onCloseWriteInKeyboard={onCloseWriteInKeyboard}
          writeInCharacterLimitAcrossContests={{
            numCharactersAllowed: numWriteInCharactersAllowedAcrossContests,
            numCharactersRemaining:
              numWriteInCharactersAllowedAcrossContests -
              numWriteInCharactersUsedAcrossContests,
          }}
          isReviewMode={isReviewMode}
          selectedStraightPartyId={selectedStraightPartyId(election, votes)}
          shouldTransliterateCandidateNames={shouldTransliterateCandidateNames}
        />
      )}
      {contest.type === 'yesno' && (
        <YesNoContest
          election={election}
          contest={contest}
          vote={vote as OptionalYesNoVote}
          updateVote={updateVote}
          isReviewMode={isReviewMode}
        />
      )}
      {contest.type === 'straight-party' && (
        <StraightPartyContest
          election={election}
          contest={contest}
          vote={vote as StraightPartyVote | undefined}
          updateVote={updateVote}
          isReviewMode={isReviewMode}
        />
      )}
      {contest.type === 'ms-either-neither' && (
        <MsEitherNeitherContest
          election={election}
          contest={contest}
          eitherNeitherContestVote={
            votes[contest.eitherNeitherContestId] as OptionalYesNoVote
          }
          pickOneContestVote={
            votes[contest.pickOneContestId] as OptionalYesNoVote
          }
          updateVote={updateVote}
          isReviewMode={isReviewMode}
        />
      )}
    </React.Fragment>
  );
}
