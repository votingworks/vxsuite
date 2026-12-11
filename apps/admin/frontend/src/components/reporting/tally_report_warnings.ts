import type { TallyReportWarning } from '@votingworks/admin-backend';
import { throwIllegalValue } from '@votingworks/basics';
import { type Election, getContestsFromIds } from '@votingworks/types';

function oxfordCommaJoin(items: string[]): string {
  if (items.length === 1) {
    // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
    return items[0]!;
  }

  if (items.length === 2) {
    return `${items[0]} and ${items[1]}`;
  }

  return `${items.slice(0, -1).join(', ')}, and ${items.slice(-1)}`;
}

interface TallyReportWarningProps {
  tallyReportWarning: TallyReportWarning;
  election: Election;
}

export interface TallyReportWarningText {
  header?: string;
  body: string;
  isInformational?: boolean;
}

export function getTallyReportWarningText({
  tallyReportWarning,
  election,
}: TallyReportWarningProps): TallyReportWarningText {
  switch (tallyReportWarning.type) {
    case 'no-reports-match-filter':
      return {
        body: `The current report parameters do not match any ballots.`,
      };

    case 'redacted':
      return {
        body: `Results for contests with fewer than ${tallyReportWarning.minimumBallotCount} ballots are redacted.`,
        isInformational: true,
      };

    case 'content-too-large':
      return {
        body: `This report is too large to be exported as a PDF. You may export the report as a CSV instead.`,
      };

    case 'privacy': {
      const targetReportLabel = tallyReportWarning.isOnlyOneReport
        ? 'This tally report'
        : `A section of this tally report`;

      switch (tallyReportWarning.subType) {
        case 'low-ballot-count':
          return {
            header: 'Potential Voter Privacy Risk',
            body: `${targetReportLabel} includes fewer than ${tallyReportWarning.minimumBallotCount} ballots.`,
          };
        case 'contest-same-vote': {
          const contests = getContestsFromIds(
            election,
            tallyReportWarning.contestIds
          );
          const baseWarningText = `${targetReportLabel} includes ${
            contests.length > 1 ? 'contests' : 'a contest'
          } where all votes are for the same option.`;
          if (contests.length <= 3) {
            return {
              header: 'Potential Voter Privacy Risk',
              body: `${baseWarningText} Check ${oxfordCommaJoin(
                contests.map((c) => c.title)
              )}.`,
            };
          }

          return {
            header: 'Potential Voter Privacy Risk',
            body: baseWarningText,
          };
        }
        default:
          return throwIllegalValue(tallyReportWarning, 'subType');
      }
    }
    default:
      throwIllegalValue(tallyReportWarning, 'type');
  }
}
