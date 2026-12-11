import { expect, test } from 'vitest';
import {
  type Admin,
  type BallotStyleGroupId,
  type Election,
  Tabulation,
} from '@votingworks/types';
import { readElectionTwoPartyPrimaryDefinition } from '@votingworks/fixtures';
import {
  canonicalizeFilter,
  canonicalizeGroupBy,
  generateBallotCountReportPdfFilename,
  generateTallyReportPdfFilename,
  isFilterEmpty,
} from './reporting.ts';

const electionTwoPartyPrimaryDefinition =
  readElectionTwoPartyPrimaryDefinition();

test('canonicalizeFilter', () => {
  expect(canonicalizeFilter({})).toEqual({});
  expect(
    canonicalizeFilter({
      precinctIds: [],
      ballotStyleGroupIds: [],
      batchIds: [],
      scannerIds: [],
      votingMethods: [],
      partyIds: [],
      adjudicationFlags: [],
      districtIds: [],
      pollingPlaceIds: [],
    })
  ).toEqual({});
  expect(
    canonicalizeFilter({
      precinctIds: ['b', 'a'],
      ballotStyleGroupIds: ['b', 'a'] as BallotStyleGroupId[],
      batchIds: ['b', 'a'],
      scannerIds: ['b', 'a'],
      votingMethods: ['precinct', 'absentee'],
      partyIds: ['b', 'a'],
      adjudicationFlags: ['isBlank', 'hasOvervote'],
      districtIds: ['district-2', 'district-1'],
      pollingPlaceIds: ['precinct-2-polling-place', 'precinct-1-polling-place'],
    })
  ).toEqual({
    precinctIds: ['a', 'b'],
    ballotStyleGroupIds: ['a', 'b'] as BallotStyleGroupId[],
    batchIds: ['a', 'b'],
    scannerIds: ['a', 'b'],
    votingMethods: ['absentee', 'precinct'],
    partyIds: ['a', 'b'],
    adjudicationFlags: ['hasOvervote', 'isBlank'],
    districtIds: ['district-1', 'district-2'],
    pollingPlaceIds: ['precinct-1-polling-place', 'precinct-2-polling-place'],
  });
  expect(canonicalizeFilter({ reportingStatus: 'notCounted' })).toEqual({
    reportingStatus: 'notCounted',
  });
});

test('canonicalizeGroupBy', () => {
  expect(canonicalizeGroupBy({})).toEqual({
    groupByScanner: false,
    groupByBatch: false,
    groupByBatchDate: false,
    groupByPollingPlace: false,
    groupByReportingStatus: false,
    groupByBallotStyle: false,
    groupByPrecinct: false,
    groupByParty: false,
    groupByVotingMethod: false,
  });

  const allTrueGroupBy: Tabulation.GroupBy = {
    groupByScanner: true,
    groupByBatch: true,
    groupByBatchDate: true,
    groupByPollingPlace: true,
    groupByReportingStatus: true,
    groupByBallotStyle: true,
    groupByPrecinct: true,
    groupByParty: true,
    groupByVotingMethod: true,
  };
  expect(canonicalizeGroupBy(allTrueGroupBy)).toEqual(allTrueGroupBy);
});

test('generateBallotCountReportPdfFilename', () => {
  const { election } = electionTwoPartyPrimaryDefinition;
  const testCases: Array<{
    filter?: Admin.FrontendReportingFilter;
    groupBy?: Tabulation.GroupBy;
    expectedFilename: string;
    isTestMode?: boolean;
    isOfficialResults?: boolean;
  }> = [
    {
      expectedFilename:
        'unofficial-full-election-ballot-count-report__2023-12-09_15-59-32.pdf',
    },
    {
      groupBy: { groupByBatchDate: true },
      expectedFilename:
        'unofficial-ballot-count-report-by-batch-date__2023-12-09_15-59-32.pdf',
    },
    {
      groupBy: { groupByReportingStatus: true },
      expectedFilename:
        'unofficial-ballot-count-report-by-reporting-status__2023-12-09_15-59-32.pdf',
    },
    {
      groupBy: { groupByPollingPlace: true },
      expectedFilename:
        'unofficial-ballot-count-report-by-polling-place__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        adjudicationFlags: ['isBlank'],
      },
      isTestMode: true,
      expectedFilename:
        'TEST-unofficial-blank-ballot-count-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        adjudicationFlags: ['hasOvervote'],
      },
      isTestMode: true,
      expectedFilename:
        'TEST-unofficial-overvoted-ballot-count-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        adjudicationFlags: ['hasUndervote'],
      },
      isTestMode: true,
      expectedFilename:
        'TEST-unofficial-undervoted-ballot-count-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        adjudicationFlags: ['hasWriteIn'],
      },
      isTestMode: true,
      expectedFilename:
        'TEST-unofficial-write-in-ballot-count-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        adjudicationFlags: ['hasCrossoverVote'],
      },
      isTestMode: true,
      expectedFilename:
        'TEST-unofficial-crossover-voted-ballot-count-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: { reportingStatus: 'counted' },
      expectedFilename:
        'unofficial-counted-ballot-count-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: { reportingStatus: 'notCounted' },
      expectedFilename:
        'unofficial-not-counted-ballot-count-report__2023-12-09_15-59-32.pdf',
    },
    {
      // No Party filter combined with two other dimensions: should be
      // treated as a 3-dimension custom filter, not under-counted as 2.
      filter: {
        partyIds: [Tabulation.NO_PARTY_ID],
        precinctIds: ['precinct-1'],
        votingMethods: ['absentee'],
      },
      expectedFilename:
        'unofficial-custom-ballot-count-report__2023-12-09_15-59-32.pdf',
    },
  ];

  for (const testCase of testCases) {
    expect(
      generateBallotCountReportPdfFilename({
        election,
        filter: testCase.filter ?? {},
        groupBy: testCase.groupBy ?? {},
        isTestMode: testCase.isTestMode ?? false,
        isOfficialResults: testCase.isOfficialResults ?? false,
        time: new Date(2023, 11, 9, 15, 59, 32),
      })
    ).toEqual(testCase.expectedFilename);
  }
});

test('generateTallyReportPdfFilename', () => {
  const { election } = electionTwoPartyPrimaryDefinition;
  const testCases: Array<{
    filter?: Admin.FrontendReportingFilter;
    groupBy?: Tabulation.GroupBy;
    expectedFilename: string;
    isTestMode?: boolean;
    isOfficialResults?: boolean;
  }> = [
    {
      expectedFilename:
        'unofficial-full-election-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      isOfficialResults: true,
      expectedFilename:
        'official-full-election-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      groupBy: { groupByBallotStyle: true },
      expectedFilename:
        'unofficial-tally-reports-by-ballot-style__2023-12-09_15-59-32.pdf',
    },
    {
      groupBy: { groupByPrecinct: true },
      expectedFilename:
        'unofficial-tally-reports-by-precinct__2023-12-09_15-59-32.pdf',
    },
    {
      groupBy: { groupByVotingMethod: true },
      expectedFilename:
        'unofficial-tally-reports-by-voting-method__2023-12-09_15-59-32.pdf',
    },
    {
      groupBy: { groupByBatch: true },
      expectedFilename:
        'unofficial-tally-reports-by-batch__2023-12-09_15-59-32.pdf',
    },
    {
      groupBy: { groupByScanner: true },
      expectedFilename:
        'unofficial-tally-reports-by-scanner__2023-12-09_15-59-32.pdf',
    },
    {
      groupBy: { groupByPrecinct: true, groupByVotingMethod: true },
      expectedFilename:
        'unofficial-tally-reports-by-precinct-and-voting-method__2023-12-09_15-59-32.pdf',
    },
    {
      filter: { precinctIds: ['precinct-1', 'precinct-2'] },
      expectedFilename:
        'unofficial-custom-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        precinctIds: ['precinct-1'],
        ballotStyleGroupIds: ['1M'] as BallotStyleGroupId[],
        votingMethods: ['absentee'],
      },
      expectedFilename:
        'unofficial-custom-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        precinctIds: ['precinct-1'],
      },
      expectedFilename:
        'unofficial-precinct-1-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        ballotStyleGroupIds: ['1M'] as BallotStyleGroupId[],
      },
      expectedFilename:
        'unofficial-custom-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        votingMethods: ['absentee'],
      },
      expectedFilename:
        'unofficial-absentee-ballots-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        scannerIds: ['VX-00-000'],
      },
      expectedFilename:
        'unofficial-scanner-VX-00-000-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        batchIds: ['12345678-0000-0000-0000-000000000000'],
      },
      expectedFilename:
        'unofficial-batch-12345678-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        ballotStyleGroupIds: ['1M'] as BallotStyleGroupId[],
        votingMethods: ['absentee'],
      },
      expectedFilename:
        'unofficial-custom-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        votingMethods: ['absentee'],
      },
      groupBy: { groupByPrecinct: true },
      expectedFilename:
        'unofficial-absentee-ballots-tally-reports-by-precinct__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        votingMethods: ['absentee'],
      },
      isTestMode: true,
      expectedFilename:
        'TEST-unofficial-absentee-ballots-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        districtIds: ['district-1'],
        votingMethods: ['absentee'],
      },
      isTestMode: true,
      expectedFilename:
        'TEST-unofficial-district-1-absentee-ballots-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        pollingPlaceIds: ['precinct-1-polling-place'],
      },
      expectedFilename:
        'unofficial-precinct-1-tally-report__2023-12-09_15-59-32.pdf',
    },
    {
      filter: {
        pollingPlaceIds: [
          'precinct-1-polling-place',
          'precinct-2-polling-place',
        ],
      },
      expectedFilename:
        'unofficial-custom-tally-report__2023-12-09_15-59-32.pdf',
    },
  ];

  for (const testCase of testCases) {
    expect(
      generateTallyReportPdfFilename({
        election,
        filter: testCase.filter ?? {},
        groupBy: testCase.groupBy ?? {},
        isTestMode: testCase.isTestMode ?? false,
        isOfficialResults: testCase.isOfficialResults ?? false,
        time: new Date(2023, 11, 9, 15, 59, 32),
      })
    ).toEqual(testCase.expectedFilename);
  }
});

test('generateReportPdfFilename when too long', () => {
  const { election: originalElection } = electionTwoPartyPrimaryDefinition;
  const election: Election = {
    ...originalElection,
    precincts: [
      {
        ...originalElection.precincts[0]!,
        id: 'precinct-1',
        name: 'A'.repeat(256),
      },
      {
        ...originalElection.precincts[1]!,
        id: 'precinct-2',
        name: 'Precinct 2',
      },
    ],
  };
  expect(
    generateTallyReportPdfFilename({
      election,
      filter: { precinctIds: ['precinct-1'] },
      groupBy: {},
      isTestMode: false,
      isOfficialResults: false,
      time: new Date(2022, 4, 11, 15, 2, 3),
    })
  ).toEqual('unofficial-custom-tally-report__2022-05-11_15-02-03.pdf');
});

test('isFilterEmpty', () => {
  expect(isFilterEmpty({})).toEqual(true);
  expect(isFilterEmpty({ batchIds: [] })).toEqual(false);
  expect(isFilterEmpty({ adjudicationFlags: [] })).toEqual(false);
  expect(isFilterEmpty({ reportingStatus: 'counted' })).toEqual(false);
  expect(isFilterEmpty({ districtIds: [] })).toEqual(false);
  expect(isFilterEmpty({ pollingPlaceIds: [] })).toEqual(false);
});
