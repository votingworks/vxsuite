import { describe, expect, test } from 'vitest';
import {
  type ContestResultsSummary,
  buildElectionResultsFixture,
  buildManualResultsFixture,
  buildSimpleMockTallyReportResults,
  getEmptyCardCounts,
} from '@votingworks/utils';
import {
  electionFamousNames2021Fixtures,
  readElectionTwoPartyPrimary,
} from '@votingworks/fixtures';
import type { Admin, ContestId, Tabulation } from '@votingworks/types';
import {
  type BallotCountReportWarning,
  type TallyReportWarning,
  getBallotCountReportWarning,
  getTallyReportWarning,
} from './warnings.ts';

const electionTwoPartyPrimary = readElectionTwoPartyPrimary();

describe('getBallotCountReportWarning', () => {
  test('does give warning when there are no reports', () => {
    expect(
      getBallotCountReportWarning({
        allCardCounts: [],
      })
    ).toEqual<BallotCountReportWarning>({
      type: 'no-reports-match-filter',
    });
  });

  test("doesn't give a warning on zero report", () => {
    expect(
      getBallotCountReportWarning({
        allCardCounts: [getEmptyCardCounts()],
      })
    ).toBeUndefined();
  });
});

describe('getTallyReportWarning', () => {
  test('does give warning when there are no reports', () => {
    expect(
      getTallyReportWarning({
        allTallyReports: [],
        election: electionTwoPartyPrimary,
        minimumBallotCount: 10,
      })
    ).toEqual<TallyReportWarning>({
      type: 'no-reports-match-filter',
    });
  });

  test("doesn't give a warning on zero report", () => {
    const election = electionFamousNames2021Fixtures.readElection();
    expect(
      getTallyReportWarning({
        allTallyReports: [
          buildSimpleMockTallyReportResults({
            election,
            scannedBallotCount: 0,
          }),
        ],
        election,
        minimumBallotCount: 10,
      })
    ).toBeUndefined();
  });

  test('does give warning when contest has votes all for one option', () => {
    const election = electionTwoPartyPrimary;

    const testCase: Array<{
      contestResultsSummaries: Record<string, ContestResultsSummary>;
      expectedContestIds: ContestId[];
    }> = [
      {
        contestResultsSummaries: {
          fishing: {
            type: 'yesno',
            ballots: 25,
            yesTally: 25,
            noTally: 0,
          },
        },
        expectedContestIds: ['fishing'],
      },
      {
        contestResultsSummaries: {
          fishing: {
            type: 'yesno',
            ballots: 25,
            yesTally: 0,
            noTally: 25,
          },
        },
        expectedContestIds: ['fishing'],
      },
      {
        contestResultsSummaries: {
          'zoo-council-mammal': {
            type: 'candidate',
            ballots: 25,
            officialOptionTallies: {
              lion: 25,
            },
          },
        },
        expectedContestIds: ['zoo-council-mammal'],
      },
      {
        contestResultsSummaries: {
          fishing: {
            type: 'yesno',
            ballots: 25,
            yesTally: 25,
            noTally: 0,
          },
          'zoo-council-mammal': {
            type: 'candidate',
            ballots: 25,
            officialOptionTallies: {
              lion: 25,
            },
          },
        },
        expectedContestIds: ['zoo-council-mammal', 'fishing'],
      },
    ];

    for (const { contestResultsSummaries, expectedContestIds } of testCase) {
      const tallyReport: Admin.TallyReportResults = {
        hasPartySplits: true,
        contestIds: [],
        cardCountsByParty: {
          '0': { bmd: [20], hmpb: [] },
          '1': getEmptyCardCounts(),
        },
        scannedResults: buildElectionResultsFixture({
          election,
          cardCounts: {
            bmd: [20],
            hmpb: [],
          },
          contestResultsSummaries,
          includeGenericWriteIn: false,
        }),
      };

      expect(
        getTallyReportWarning({
          allTallyReports: [tallyReport],
          election,
          minimumBallotCount: 10,
        })
      ).toEqual<TallyReportWarning>({
        type: 'privacy',
        subType: 'contest-same-vote',
        contestIds: expectedContestIds,
        isOnlyOneReport: false,
      });
    }
  });

  test.each([
    { ballotCount: 5, minimumBallotCount: 10, expectWarning: true },
    { ballotCount: 10, minimumBallotCount: 10, expectWarning: false },
    { ballotCount: 15, minimumBallotCount: 20, expectWarning: true },
    { ballotCount: 20, minimumBallotCount: 20, expectWarning: false },
  ])(
    'low ballot count warning with $ballotCount ballots and minimum $minimumBallotCount',
    ({ ballotCount, minimumBallotCount, expectWarning }) => {
      const election = electionFamousNames2021Fixtures.readElection();
      const cardCounts: Tabulation.CardCounts = {
        bmd: [ballotCount],
        hmpb: [],
      };
      const tallyReport: Admin.TallyReportResults = {
        hasPartySplits: false,
        cardCounts,
        contestIds: [],
        scannedResults: buildElectionResultsFixture({
          election,
          cardCounts,
          contestResultsSummaries: {},
          includeGenericWriteIn: false,
        }),
      };

      expect(
        getTallyReportWarning({
          allTallyReports: [tallyReport],
          election,
          minimumBallotCount,
        })
      ).toEqual<TallyReportWarning | undefined>(
        expectWarning
          ? {
              type: 'privacy',
              subType: 'low-ballot-count',
              minimumBallotCount,
              isOnlyOneReport: true,
            }
          : undefined
      );
      expect(
        getTallyReportWarning({
          allTallyReports: [tallyReport],
          election,
          minimumBallotCount,
          redactLowBallotCounts: true,
        })
      ).toBeUndefined();
    }
  );

  test('same vote warning ignores redacted contests', () => {
    const election = electionTwoPartyPrimary;
    const tallyReport: Admin.TallyReportResults = {
      hasPartySplits: true,
      contestIds: ['best-animal-mammal', 'fishing'],
      cardCountsByParty: {
        '0': { bmd: [25], hmpb: [] },
      },
      scannedResults: buildElectionResultsFixture({
        election,
        cardCounts: { bmd: [25], hmpb: [] },
        contestResultsSummaries: {
          'best-animal-mammal': {
            type: 'candidate',
            ballots: 25,
            officialOptionTallies: { horse: 25 },
          },
          fishing: { type: 'yesno', ballots: 5, yesTally: 3, noTally: 2 },
        },
        includeGenericWriteIn: false,
      }),
      manualResults: buildManualResultsFixture({
        election,
        ballotCount: 4,
        contestResultsSummaries: {
          fishing: { type: 'yesno', ballots: 4, yesTally: 2, noTally: 2 },
        },
      }),
    };

    expect(
      getTallyReportWarning({
        allTallyReports: [tallyReport],
        election,
        minimumBallotCount: 10,
      })
    ).toEqual<TallyReportWarning>({
      type: 'privacy',
      subType: 'contest-same-vote',
      contestIds: ['best-animal-mammal'],
      isOnlyOneReport: true,
    });
    expect(
      getTallyReportWarning({
        allTallyReports: [tallyReport],
        election,
        minimumBallotCount: 10,
        redactLowBallotCounts: true,
      })
    ).toEqual<TallyReportWarning>({
      type: 'privacy',
      subType: 'contest-same-vote',
      contestIds: ['best-animal-mammal'],
      isOnlyOneReport: true,
    });

    const unanimousRedactedTallyReport: Admin.TallyReportResults = {
      ...tallyReport,
      scannedResults: buildElectionResultsFixture({
        election,
        cardCounts: { bmd: [25], hmpb: [] },
        contestResultsSummaries: {
          'best-animal-mammal': {
            type: 'candidate',
            ballots: 25,
            officialOptionTallies: { horse: 15, otter: 10 },
          },
          fishing: { type: 'yesno', ballots: 5, yesTally: 5, noTally: 0 },
        },
        includeGenericWriteIn: false,
      }),
      manualResults: buildManualResultsFixture({
        election,
        ballotCount: 4,
        contestResultsSummaries: {
          fishing: { type: 'yesno', ballots: 4, yesTally: 4, noTally: 0 },
        },
      }),
    };
    expect(
      getTallyReportWarning({
        allTallyReports: [unanimousRedactedTallyReport],
        election,
        minimumBallotCount: 10,
      })
    ).toEqual<TallyReportWarning>({
      type: 'privacy',
      subType: 'contest-same-vote',
      contestIds: ['fishing'],
      isOnlyOneReport: true,
    });
    expect(
      getTallyReportWarning({
        allTallyReports: [unanimousRedactedTallyReport],
        election,
        minimumBallotCount: 10,
        redactLowBallotCounts: true,
      })
    ).toBeUndefined();
    expect(
      getTallyReportWarning({
        allTallyReports: [unanimousRedactedTallyReport],
        election,
        minimumBallotCount: 9,
        redactLowBallotCounts: true,
      })
    ).toEqual<TallyReportWarning>({
      type: 'privacy',
      subType: 'contest-same-vote',
      contestIds: ['fishing'],
      isOnlyOneReport: true,
    });
  });

  test('low ballot count warning for primary report with no partisan counts', () => {
    const election = electionTwoPartyPrimary;
    const scannedCounts = 3;
    const manualCounts = 1;
    const tallyReport: Admin.TallyReportResults = {
      cardCountsByParty: Object.fromEntries(
        election.parties.map((party) => [party.id, getEmptyCardCounts()])
      ),
      contestIds: [],
      hasPartySplits: true,
      manualResults: buildManualResultsFixture({
        ballotCount: manualCounts,
        contestResultsSummaries: {},
        election,
      }),
      scannedResults: buildElectionResultsFixture({
        cardCounts: { bmd: [scannedCounts], hmpb: [] },
        contestResultsSummaries: {},
        election,
        includeGenericWriteIn: false,
      }),
    };

    expect(
      getTallyReportWarning({
        allTallyReports: [tallyReport],
        election,
        minimumBallotCount: 10,
      })
    ).toEqual<TallyReportWarning>({
      isOnlyOneReport: true,
      minimumBallotCount: 10,
      subType: 'low-ballot-count',
      type: 'privacy',
    });

    expect(
      getTallyReportWarning({
        allTallyReports: [tallyReport],
        election,
        minimumBallotCount: scannedCounts + manualCounts,
      })
    ).toBeUndefined();
  });

  test('includes manual results   assessing all-same-vote privacy risk', () => {
    const election = electionTwoPartyPrimary;

    const scannedResults: Tabulation.ElectionResults =
      buildElectionResultsFixture({
        election,
        cardCounts: {
          bmd: [25],
          hmpb: [],
        },
        contestResultsSummaries: {
          fishing: {
            type: 'yesno',
            ballots: 25,
            yesTally: 25,
            noTally: 0,
          },
        },
        includeGenericWriteIn: false,
      });

    const tallyReportWithoutManualResults: Admin.TallyReportResults = {
      hasPartySplits: true,
      contestIds: [],
      cardCountsByParty: {
        '0': { bmd: [25], hmpb: [] },
        '1': getEmptyCardCounts(),
      },
      scannedResults,
    };

    const tallyReportWithManualResults: Admin.TallyReportResults = {
      hasPartySplits: true,
      contestIds: [],
      cardCountsByParty: {
        '0': { bmd: [25], hmpb: [], manual: 10 },
        '1': getEmptyCardCounts(),
      },
      scannedResults,
      manualResults: buildManualResultsFixture({
        ballotCount: 10,
        election,
        contestResultsSummaries: {
          fishing: {
            type: 'yesno',
            ballots: 10,
            yesTally: 9,
            noTally: 1, // this should prevent the warning
          },
        },
      }),
    };

    expect(
      getTallyReportWarning({
        allTallyReports: [tallyReportWithoutManualResults],
        election,
        minimumBallotCount: 10,
      })
    ).toEqual<TallyReportWarning>({
      contestIds: ['fishing'],
      isOnlyOneReport: false,
      subType: 'contest-same-vote',
      type: 'privacy',
    });

    expect(
      getTallyReportWarning({
        allTallyReports: [tallyReportWithManualResults],
        election,
        minimumBallotCount: 10,
      })
    ).toBeUndefined();
  });
});
