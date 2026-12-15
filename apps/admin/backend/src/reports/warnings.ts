import type { PdfError } from '@votingworks/printing';
import { assertDefined } from '@votingworks/basics';
import type {
  Admin,
  ContestId,
  Election,
  Tabulation,
} from '@votingworks/types';
import {
  combineElectionResults,
  convertManualElectionResults,
  getBallotCount,
  isContestRedacted,
  isLowBallotCount,
} from '@votingworks/utils';

/**
 * A warning about a generated ballot count report to be shown to the user.
 */
export type BallotCountReportWarning =
  | { type: 'no-reports-match-filter' }
  | { type: PdfError };

/**
 * Defines the warnings that should be presented to the user for a given
 * ballot count report, if any. Report may risk privacy violations or may
 * be malformed due to bad parameters.
 */
export function getBallotCountReportWarning({
  allCardCounts,
}: {
  allCardCounts: Tabulation.GroupList<Tabulation.CardCounts>;
}): BallotCountReportWarning | undefined {
  if (allCardCounts.length === 0) {
    return {
      type: 'no-reports-match-filter',
    };
  }
}

type TallyReportPrivacyWarning =
  | {
      type: 'privacy';
      subType: 'low-ballot-count';
      minimumBallotCount: number;
      isOnlyOneReport: boolean;
    }
  | {
      type: 'privacy';
      subType: 'contest-same-vote';
      contestIds: ContestId[];
      isOnlyOneReport: boolean;
    };

/**
 * A warning about a generated tally report to be shown to the user.
 */
export type TallyReportWarning =
  | { type: 'no-reports-match-filter' }
  | TallyReportPrivacyWarning
  | { type: PdfError };

/**
 * Checks if all votes in a contest are for the same option or candidate. This
 * is a simple proxy for whether contest results constitute a privacy risk, and
 * could certainly be improved in the future.
 */
function contestHasAllSameVote(
  contestResults: Tabulation.ContestResults
): boolean {
  if (contestResults.ballots === 0) return false;

  if (contestResults.contestType === 'yesno') {
    return Object.values(contestResults.tallies).some(
      (tally) => tally === contestResults.ballots
    );
  }

  return Object.values(contestResults.tallies).some(
    (candidateTally) => candidateTally.tally === contestResults.ballots
  );
}

/**
 * Returns the contest IDs of unredacted contests where all votes are the same.
 */
function getAllSameVoteContestIds({
  tallyReport,
  election,
  redactBelowBallotCount,
}: {
  tallyReport: Admin.TallyReportResults;
  election: Election;
  redactBelowBallotCount?: number;
}): ContestId[] {
  // The current operating assumption is that the difference between manual and
  // scanned ballots is not relevant to this privacy, so we combine them.
  const allElectionResults = tallyReport.manualResults
    ? [
        tallyReport.scannedResults,
        convertManualElectionResults(tallyReport.manualResults),
      ]
    : [tallyReport.scannedResults];
  const electionResults = combineElectionResults({
    election,
    allElectionResults,
  });

  const allSameVoteContestIds: ContestId[] = [];

  for (const contestResults of Object.values(electionResults.contestResults)) {
    const { contestId } = contestResults;
    if (
      contestHasAllSameVote(contestResults) &&
      !isContestRedacted({
        scannedContestResults: assertDefined(
          tallyReport.scannedResults.contestResults[contestId]
        ),
        manualContestResults:
          tallyReport.manualResults?.contestResults[contestId],
        redactBelowBallotCount,
      })
    ) {
      allSameVoteContestIds.push(contestId);
    }
  }

  return allSameVoteContestIds;
}

/**
 * Defines the warnings that should be presented to the user for a given
 * tally report, if any. Report may risk privacy violations or may
 * be malformed due to bad parameters.
 */
export function getTallyReportWarning({
  allTallyReports,
  election,
  minimumBallotCount,
  redactLowBallotCounts,
}: {
  allTallyReports: Tabulation.GroupList<Admin.TallyReportResults>;
  election: Election;
  minimumBallotCount: number;
  redactLowBallotCounts?: boolean;
}): TallyReportWarning | undefined {
  if (allTallyReports.length === 0) {
    return {
      type: 'no-reports-match-filter',
    };
  }

  // The tally report type can contain either a single set of results for
  // a general election, or multiple sets of results for a primary election.
  // We want to separate the ballot counts out for each.
  const allCardCounts = allTallyReports.flatMap((tallyReport) => {
    if (tallyReport.hasPartySplits) {
      const partisanCounts = Object.values(tallyReport.cardCountsByParty);
      if (partisanCounts.some((cc) => getBallotCount(cc) > 0)) {
        return partisanCounts;
      }

      // Since there are no partisan counts, we use card count totals as a proxy
      // for nonpartisan counts, which have a `Tabulation.NO_PARTY_ID` party ID
      // and don't appear in `cardCountsByParty`.
      return [
        {
          ...tallyReport.scannedResults.cardCounts,
          manual: tallyReport.manualResults?.ballotCount,
        },
      ];
    }

    return [tallyReport.cardCounts];
  });
  const isOnlyOneReport = allCardCounts.length === 1;
  const redactBelowBallotCount = redactLowBallotCounts
    ? minimumBallotCount
    : undefined;

  // Check for the privacy risk of contests with all the same vote
  for (const tallyReport of allTallyReports) {
    const sameVoteContestIds = getAllSameVoteContestIds({
      tallyReport,
      election,
      redactBelowBallotCount,
    });

    if (sameVoteContestIds.length > 0) {
      return {
        type: 'privacy',
        subType: 'contest-same-vote',
        contestIds: sameVoteContestIds,
        isOnlyOneReport,
      };
    }
  }

  if (redactLowBallotCounts) {
    return undefined;
  }

  // Check for the privacy risk of reports with low ballot counts
  for (const cardCounts of allCardCounts) {
    const ballotCount = getBallotCount(cardCounts);
    if (isLowBallotCount({ ballotCount, minimumBallotCount })) {
      return {
        type: 'privacy',
        subType: 'low-ballot-count',
        minimumBallotCount,
        isOnlyOneReport,
      };
    }
  }
}
