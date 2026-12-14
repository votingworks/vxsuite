import { describe, expect, test } from 'vitest';
import { electionTwoPartyPrimaryFixtures } from '@votingworks/fixtures';
import { find } from '@votingworks/basics';
import { type CandidateContest, Tabulation } from '@votingworks/types';
import { buildContestResultsFixture } from './tabulation.ts';
import {
  getRedactedTallyReportCandidateRows,
  getTallyReportCandidateRows,
  isContestRedacted,
  isLowBallotCount,
  shorthandTallyReportCandidateRow,
} from './tally_reports.ts';

const electionDefinition =
  electionTwoPartyPrimaryFixtures.readElectionDefinition();
const { election } = electionDefinition;

const contestId = 'zoo-council-mammal';
const contest = find(
  election.contests,
  (c) => c.id === contestId
) as CandidateContest;

test('getTallyReportRows - no aggregation', () => {
  const scannedContestResults = buildContestResultsFixture({
    contest,
    includeGenericWriteIn: false,
    contestResultsSummary: {
      type: 'candidate',
      ballots: 50,
      officialOptionTallies: {
        zebra: 40,
      },
      writeInOptionTallies: {
        'write-in-1': {
          name: 'Write-In 1',
          tally: 5,
        },
        'write-in-2': {
          name: 'Write-In 2',
          tally: 5,
        },
        [Tabulation.PENDING_WRITE_IN_ID]: {
          ...Tabulation.PENDING_WRITE_IN_CANDIDATE,
          tally: 1,
        },
      },
    },
  }) as Tabulation.CandidateContestResults;

  const manualContestResults = buildContestResultsFixture({
    contest,
    includeGenericWriteIn: false,
    contestResultsSummary: {
      type: 'candidate',
      ballots: 50,
      officialOptionTallies: {
        zebra: 20,
        lion: 20,
      },
      writeInOptionTallies: {
        'write-in-1': {
          name: 'Write-In 1',
          tally: 5,
        },
        'write-in-3': {
          name: 'Write-In 3',
          tally: 5,
        },
      },
    },
  }) as Tabulation.CandidateContestResults;

  expect(
    getTallyReportCandidateRows({
      contest,
      scannedContestResults,
      aggregateInsignificantWriteIns: false,
    }).map(shorthandTallyReportCandidateRow)
  ).toEqual([
    ['zebra', 'Zebra', 40, 0],
    ['lion', 'Lion', 0, 0],
    ['kangaroo', 'Kangaroo', 0, 0],
    ['elephant', 'Elephant', 0, 0],
    ['write-in-1', 'Write-In 1 (Write-In)', 5, 0],
    ['write-in-2', 'Write-In 2 (Write-In)', 5, 0],
    ['write-in', 'Unadjudicated Write-In', 1, 0],
  ]);

  expect(
    getTallyReportCandidateRows({
      contest,
      scannedContestResults,
      manualContestResults,
      aggregateInsignificantWriteIns: false,
    }).map(shorthandTallyReportCandidateRow)
  ).toEqual([
    ['zebra', 'Zebra', 40, 20],
    ['lion', 'Lion', 0, 20],
    ['kangaroo', 'Kangaroo', 0, 0],
    ['elephant', 'Elephant', 0, 0],
    ['write-in-1', 'Write-In 1 (Write-In)', 5, 5],
    ['write-in-2', 'Write-In 2 (Write-In)', 5, 0],
    ['write-in-3', 'Write-In 3 (Write-In)', 0, 5],
    ['write-in', 'Unadjudicated Write-In', 1, 0],
  ]);
});

test('getTallyReportRows - no aggregation emits zero-tally write-in candidates even when winners have votes', () => {
  // Regression guard for qualified-write-in mode: a qualified candidate
  // adjudicated to 0 votes must still appear as its own row rather than being
  // bucketed into an (empty, and therefore dropped) "Other Write-In" row.
  // This is the case where aggregation would hide the candidate because
  // leastNumberVotesForWinner > 0 and tally 0 falls below the threshold.
  const scannedContestResults = buildContestResultsFixture({
    contest,
    includeGenericWriteIn: false,
    contestResultsSummary: {
      type: 'candidate',
      ballots: 100,
      officialOptionTallies: {
        zebra: 50,
        lion: 30,
        kangaroo: 10,
        elephant: 5,
      },
      writeInOptionTallies: {
        'qualified-writein': {
          name: 'Qualified Candidate',
          tally: 0,
        },
      },
    },
  }) as Tabulation.CandidateContestResults;

  expect(
    getTallyReportCandidateRows({
      contest,
      scannedContestResults,
      aggregateInsignificantWriteIns: false,
    }).map(shorthandTallyReportCandidateRow)
  ).toEqual([
    ['zebra', 'Zebra', 50, 0],
    ['lion', 'Lion', 30, 0],
    ['kangaroo', 'Kangaroo', 10, 0],
    ['elephant', 'Elephant', 5, 0],
    ['qualified-writein', 'Qualified Candidate (Write-In)', 0, 0],
  ]);

  // Contrast: with aggregation, the same 0-tally write-in is dropped — the
  // qualified candidate's name no longer appears. The report falls back to a
  // generic "Write-In" placeholder row.
  expect(
    getTallyReportCandidateRows({
      contest,
      scannedContestResults,
      aggregateInsignificantWriteIns: true,
    }).map(shorthandTallyReportCandidateRow)
  ).toEqual([
    ['zebra', 'Zebra', 50, 0],
    ['lion', 'Lion', 30, 0],
    ['kangaroo', 'Kangaroo', 10, 0],
    ['elephant', 'Elephant', 5, 0],
    ['write-in', 'Write-In', 0, 0],
  ]);
});

describe('getTallyReportRows - aggregating insignificant write-ins', () => {
  const preAdjudicationScannedContestResults: Tabulation.CandidateContestResults =
    buildContestResultsFixture({
      contest,
      contestResultsSummary: {
        type: 'candidate',
        ballots: 100,
        officialOptionTallies: {
          zebra: 50,
          lion: 15,
          kangaroo: 10,
          elephant: 5,
        },
        writeInOptionTallies: {
          [Tabulation.PENDING_WRITE_IN_ID]: {
            ...Tabulation.PENDING_WRITE_IN_CANDIDATE,
            tally: 30,
          },
        },
      },
    }) as Tabulation.CandidateContestResults;

  const midAdjudicationScannedContestResults: Tabulation.CandidateContestResults =
    buildContestResultsFixture({
      contest,
      contestResultsSummary: {
        type: 'candidate',
        ballots: 100,
        officialOptionTallies: {
          zebra: 50,
          lion: 15,
          kangaroo: 10,
          elephant: 5,
        },
        writeInOptionTallies: {
          'write-in-1': {
            name: 'Write-In 1',
            tally: 15,
          },
          'write-in-2': {
            name: 'Write-In 2',
            tally: 3,
          },
          'write-in-3': {
            name: 'Write-In 3',
            tally: 2,
          },
          [Tabulation.PENDING_WRITE_IN_ID]: {
            ...Tabulation.PENDING_WRITE_IN_CANDIDATE,
            tally: 10,
          },
        },
      },
    }) as Tabulation.CandidateContestResults;

  const postAdjudicationScannedContestResults: Tabulation.CandidateContestResults =
    buildContestResultsFixture({
      contest,
      contestResultsSummary: {
        type: 'candidate',
        ballots: 100,
        officialOptionTallies: {
          zebra: 50,
          lion: 15,
          kangaroo: 10,
          elephant: 5,
        },
        writeInOptionTallies: {
          'write-in-1': {
            name: 'Write-In 1',
            tally: 25,
          },
          'write-in-2': {
            name: 'Write-In 2',
            tally: 3,
          },
          'write-in-3': {
            name: 'Write-In 3',
            tally: 2,
          },
        },
      },
      includeGenericWriteIn: false,
    }) as Tabulation.CandidateContestResults;

  const manualContestResults: Tabulation.CandidateContestResults =
    buildContestResultsFixture({
      contest,
      contestResultsSummary: {
        type: 'candidate',
        ballots: 50,
        officialOptionTallies: {
          zebra: 10,
          lion: 5,
          kangaroo: 5,
          elephant: 0,
        },
        writeInOptionTallies: {
          'write-in-4': {
            name: 'Write-In 4',
            tally: 30,
          },
        },
      },
      includeGenericWriteIn: false,
    }) as Tabulation.CandidateContestResults;

  test('with manual results', () => {
    expect(
      getTallyReportCandidateRows({
        contest,
        scannedContestResults: preAdjudicationScannedContestResults,
        manualContestResults,
        aggregateInsignificantWriteIns: true,
      }).map(shorthandTallyReportCandidateRow)
    ).toEqual([
      ['zebra', 'Zebra', 50, 10],
      ['lion', 'Lion', 15, 5],
      ['kangaroo', 'Kangaroo', 10, 5],
      ['elephant', 'Elephant', 5, 0],
      ['write-in-4', 'Write-In 4 (Write-In)', 0, 30],
      ['write-in', 'Unadjudicated Write-In', 30, 0],
    ]);

    expect(
      getTallyReportCandidateRows({
        contest,
        scannedContestResults: midAdjudicationScannedContestResults,
        manualContestResults,
        aggregateInsignificantWriteIns: true,
      }).map(shorthandTallyReportCandidateRow)
    ).toEqual([
      ['zebra', 'Zebra', 50, 10],
      ['lion', 'Lion', 15, 5],
      ['kangaroo', 'Kangaroo', 10, 5],
      ['elephant', 'Elephant', 5, 0],
      ['write-in-4', 'Write-In 4 (Write-In)', 0, 30],
      ['write-in-other', 'Other Write-In', 20, 0],
      ['write-in', 'Unadjudicated Write-In', 10, 0],
    ]);

    expect(
      getTallyReportCandidateRows({
        contest,
        scannedContestResults: postAdjudicationScannedContestResults,
        manualContestResults,
        aggregateInsignificantWriteIns: true,
      }).map(shorthandTallyReportCandidateRow)
    ).toEqual([
      ['zebra', 'Zebra', 50, 10],
      ['lion', 'Lion', 15, 5],
      ['kangaroo', 'Kangaroo', 10, 5],
      ['elephant', 'Elephant', 5, 0],
      ['write-in-4', 'Write-In 4 (Write-In)', 0, 30],
      ['write-in-1', 'Write-In 1 (Write-In)', 25, 0],
      ['write-in-other', 'Other Write-In', 5, 0],
    ]);
  });

  test('without manual results', () => {
    expect(
      getTallyReportCandidateRows({
        contest,
        scannedContestResults: postAdjudicationScannedContestResults,
        aggregateInsignificantWriteIns: true,
      }).map(shorthandTallyReportCandidateRow)
    ).toEqual([
      ['zebra', 'Zebra', 50, 0],
      ['lion', 'Lion', 15, 0],
      ['kangaroo', 'Kangaroo', 10, 0],
      ['elephant', 'Elephant', 5, 0],
      ['write-in-1', 'Write-In 1 (Write-In)', 25, 0],
      ['write-in-other', 'Other Write-In', 5, 0],
    ]);
  });

  test('when no significant write-ins, buckets all write-ins', () => {
    expect(
      getTallyReportCandidateRows({
        contest,
        scannedContestResults: buildContestResultsFixture({
          contest,
          contestResultsSummary: {
            type: 'candidate',
            ballots: 100,
            officialOptionTallies: {
              zebra: 50,
              lion: 25,
              kangaroo: 15,
              elephant: 5,
            },
            writeInOptionTallies: {
              'write-in-1': {
                name: 'Write-In 1',
                tally: 5,
              },
            },
          },
        }) as Tabulation.CandidateContestResults,
        aggregateInsignificantWriteIns: true,
      }).map(shorthandTallyReportCandidateRow)
    ).toEqual([
      ['zebra', 'Zebra', 50, 0],
      ['lion', 'Lion', 25, 0],
      ['kangaroo', 'Kangaroo', 15, 0],
      ['elephant', 'Elephant', 5, 0],
      ['write-in-other', 'Write-In', 5, 0],
    ]);
  });

  test('when contest has more seats than candidates, shows all write-in candidates', () => {
    const mockContest: CandidateContest = {
      type: 'candidate',
      seats: 3,
      allowWriteIns: true,
      districtId: 'id',
      title: 'Title',
      id: 'id',
      candidates: [
        {
          id: 'official',
          name: 'Official',
        },
      ],
    };

    expect(
      getTallyReportCandidateRows({
        contest: mockContest,
        scannedContestResults: buildContestResultsFixture({
          contest: mockContest,
          contestResultsSummary: {
            type: 'candidate',
            ballots: 100,
            officialOptionTallies: {
              official: 70,
            },
            writeInOptionTallies: {
              'write-in-1': {
                name: 'Write-In 1',
                tally: 30,
              },
            },
          },
        }) as Tabulation.CandidateContestResults,
        aggregateInsignificantWriteIns: true,
      }).map(shorthandTallyReportCandidateRow)
    ).toEqual([
      ['official', 'Official', 70, 0],
      ['write-in-1', 'Write-In 1 (Write-In)', 30, 0],
    ]);
  });

  test('in low-vote contest, non-winning write-ins stay bucketed', () => {
    const lowVoteContest: CandidateContest = {
      type: 'candidate',
      seats: 1,
      allowWriteIns: true,
      districtId: 'id',
      title: 'Title',
      id: 'id',
      candidates: [
        { id: 'alice', name: 'Alice' },
        { id: 'bob', name: 'Bob' },
      ],
    };

    expect(
      getTallyReportCandidateRows({
        contest: lowVoteContest,
        scannedContestResults: buildContestResultsFixture({
          contest: lowVoteContest,
          contestResultsSummary: {
            type: 'candidate',
            ballots: 20,
            officialOptionTallies: {
              alice: 5,
              bob: 3,
            },
            writeInOptionTallies: {
              'write-in-1': { name: 'Write-In 1', tally: 4 },
              'write-in-2': { name: 'Write-In 2', tally: 3 },
              'write-in-3': { name: 'Write-In 3', tally: 2 },
              'write-in-4': { name: 'Write-In 4', tally: 2 },
              'write-in-5': { name: 'Write-In 5', tally: 1 },
            },
          },
        }) as Tabulation.CandidateContestResults,
        aggregateInsignificantWriteIns: true,
      }).map(shorthandTallyReportCandidateRow)
    ).toEqual([
      ['alice', 'Alice', 5, 0],
      ['bob', 'Bob', 3, 0],
      ['write-in-other', 'Write-In', 12, 0],
    ]);
  });

  test('when there is no write-in data at all, a placeholder row is included for write-in contests', () => {
    expect(
      getTallyReportCandidateRows({
        contest,
        scannedContestResults: buildContestResultsFixture({
          contest,
          contestResultsSummary: {
            type: 'candidate',
            ballots: 100,
            officialOptionTallies: {
              zebra: 70,
              lion: 15,
              kangaroo: 10,
              elephant: 5,
            },
          },
        }) as Tabulation.CandidateContestResults,
        aggregateInsignificantWriteIns: true,
      }).map(shorthandTallyReportCandidateRow)
    ).toEqual([
      ['zebra', 'Zebra', 70, 0],
      ['lion', 'Lion', 15, 0],
      ['kangaroo', 'Kangaroo', 10, 0],
      ['elephant', 'Elephant', 5, 0],
      ['write-in', 'Write-In', 0, 0],
    ]);
  });
});

test('getRedactedTallyReportCandidateRows', () => {
  expect(
    getRedactedTallyReportCandidateRows(contest).map(
      shorthandTallyReportCandidateRow
    )
  ).toEqual([
    ['zebra', 'Zebra', 0, 0],
    ['lion', 'Lion', 0, 0],
    ['kangaroo', 'Kangaroo', 0, 0],
    ['elephant', 'Elephant', 0, 0],
    [Tabulation.GENERIC_WRITE_IN_ID, Tabulation.GENERIC_WRITE_IN_NAME, 0, 0],
  ]);

  const noWriteInContest = find(
    election.contests,
    (c) => c.id === 'best-animal-mammal'
  ) as CandidateContest;
  expect(
    getRedactedTallyReportCandidateRows(noWriteInContest).map((row) => row.id)
  ).toEqual(noWriteInContest.candidates.map((c) => c.id));
});

test.each([
  { ballotCount: 0, minimumBallotCount: 10, expected: false },
  { ballotCount: 1, minimumBallotCount: 10, expected: true },
  { ballotCount: 9, minimumBallotCount: 10, expected: true },
  { ballotCount: 10, minimumBallotCount: 10, expected: false },
  { ballotCount: 5, minimumBallotCount: undefined, expected: false },
])(
  'isLowBallotCount($ballotCount, $minimumBallotCount)',
  ({ ballotCount, minimumBallotCount, expected }) => {
    expect(isLowBallotCount({ ballotCount, minimumBallotCount })).toEqual(
      expected
    );
  }
);

test('isContestRedacted combines scanned and manual ballots', () => {
  const scannedContestResults = buildContestResultsFixture({
    contest,
    contestResultsSummary: { type: 'candidate', ballots: 6 },
  });
  const manualContestResults = buildContestResultsFixture({
    contest,
    contestResultsSummary: { type: 'candidate', ballots: 4 },
  });
  expect(
    isContestRedacted({ scannedContestResults, redactBelowBallotCount: 10 })
  ).toEqual(true);
  expect(
    isContestRedacted({
      scannedContestResults,
      manualContestResults,
      redactBelowBallotCount: 10,
    })
  ).toEqual(false);
  expect(isContestRedacted({ scannedContestResults })).toEqual(false);
});
