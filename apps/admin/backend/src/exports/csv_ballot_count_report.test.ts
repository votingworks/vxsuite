import { expect, test } from 'vitest';
import {
  electionFamousNames2021Fixtures,
  electionTwoPartyPrimaryFixtures,
  makeTemporaryDirectory,
} from '@votingworks/fixtures';
import {
  type BallotStyle,
  type BallotStyleGroupId,
  formatBallotHash,
  type Tabulation,
} from '@votingworks/types';
import { find } from '@votingworks/basics';
import { buildManualResultsFixture } from '@votingworks/utils';
import { createElectionDefinition } from '@votingworks/test-utils';
import {
  type MockCastVoteRecordFile,
  addMockCvrFileToStore,
} from '../../test/mock_cvr_file.ts';
import { iterableToString, mockFileName, parseCsv } from '../../test/csv.ts';
import { Store } from '../store.ts';
import { generateBallotCountReportCsv } from './csv_ballot_count_report.ts';
import { writeTempElectionZip } from '../../test/app.ts';

test('uses appropriate headers', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;

  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  store.setCurrentElectionId(electionId);

  // add some mock cast vote records with one vote each
  const mockCastVoteRecordAttributes = {
    ballotStyleGroupId: '1M' as BallotStyleGroupId,
    batchId: 'batch-1',
    scannerId: 'scanner-1',
    precinctId: 'precinct-1',
    votingMethod: 'precinct',
    votes: {},
  } as const;

  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    {
      ...mockCastVoteRecordAttributes,
      card: { type: 'bmd' },
      multiplier: 1,
    },
    {
      ...mockCastVoteRecordAttributes,
      card: { type: 'hmpb', sheetNumber: 1 },
      multiplier: 2,
    },
    {
      ...mockCastVoteRecordAttributes,
      card: { type: 'hmpb', sheetNumber: 2 },
      multiplier: 2,
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile,
    store,
    pollingPlaceId: 'precinct-1-polling-place',
  });
  store.setManualResults({
    electionId,
    precinctId: 'precinct-1',
    ballotStyleGroupId: '1M',
    votingMethod: 'precinct',
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 5,
      contestResultsSummaries: {},
    }),
  });

  const SHARED_ROW_VALUES: Record<string, string> = {
    'Precinct ID': 'precinct-1',
    Precinct: 'Precinct 1',
    'Ballot Style ID': '1M',
    Party: 'Mammal',
    'Party ID': '0',
    'Voting Method': 'Precinct',
    'Polling Place': 'Precinct 1',
    'Polling Place ID': 'precinct-1-polling-place',
    'Batch ID': 'batch-1',
    'Scanner ID': 'scanner-1',
    Scanned: '3',
    Manual: '5',
    Total: '8',
  };

  const testCases: Array<{
    filter?: Tabulation.Filter;
    groupBy?: Tabulation.GroupBy;
    expectedHeaders: string[];
    additionalRowAttributes?: Record<string, string>;
  }> = [
    // single groupings
    {
      groupBy: { groupByPrecinct: true },
      expectedHeaders: [
        'Precinct',
        'Precinct ID',
        'Manual',
        'Scanned',
        'Total',
      ],
    },
    {
      groupBy: { groupByParty: true },
      expectedHeaders: ['Party', 'Party ID', 'Manual', 'Scanned', 'Total'],
    },
    {
      groupBy: { groupByVotingMethod: true },
      expectedHeaders: ['Voting Method', 'Manual', 'Scanned', 'Total'],
    },
    // manual ballots can't be attributed to a polling place
    {
      groupBy: { groupByPollingPlace: true },
      expectedHeaders: [
        'Polling Place',
        'Polling Place ID',
        'Manual',
        'Scanned',
        'Total',
      ],
      additionalRowAttributes: { Manual: '0', Total: '3' },
    },
    // multiple groupings
    {
      groupBy: { groupByPrecinct: true, groupByVotingMethod: true },
      expectedHeaders: [
        'Precinct',
        'Precinct ID',
        'Voting Method',
        'Manual',
        'Scanned',
        'Total',
      ],
    },
    // single filters
    {
      filter: { ballotStyleGroupIds: ['1M'] as BallotStyleGroupId[] },
      expectedHeaders: [
        'Party',
        'Party ID',
        'Ballot Style ID',
        'Manual',
        'Scanned',
        'Total',
      ],
    },
    {
      filter: { partyIds: ['0'] },
      expectedHeaders: ['Party', 'Party ID', 'Manual', 'Scanned', 'Total'],
    },
    // multi filters
    {
      filter: { partyIds: ['0', '1'] },
      expectedHeaders: ['Included Parties', 'Manual', 'Scanned', 'Total'],
      additionalRowAttributes: {
        'Included Parties': 'Mammal, Fish',
      },
    },
  ];

  for (const testCase of testCases) {
    const iterable = generateBallotCountReportCsv({
      store,
      filter: testCase.filter,
      groupBy: testCase.groupBy,
      includeSheetCounts: false,
      filename: mockFileName(),
    });
    const fileContents = await iterableToString(iterable);
    const { metadata, headers, rows } = parseCsv(fileContents);
    expect(metadata).toEqual({
      title: 'test-file-name',
      ballotHash: formatBallotHash(electionDefinition.ballotHash),
    });
    expect(headers).toEqual([...testCase.expectedHeaders]);

    const row = find(rows, (r) => r['Total'] !== '0');
    const expectedAttributes: Record<string, string> = {
      ...SHARED_ROW_VALUES,
      ...(testCase.additionalRowAttributes || {}),
    };
    for (const [header, value] of Object.entries(row)) {
      expect(value).toEqual(expectedAttributes[header]);
    }
  }
});

test('nonpartisan ballot style in closed primary', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const baseElection = electionTwoPartyPrimaryFixtures.readElection();

  const nonPartisanGroupId = '1-NP';
  const nonPartisanBallotStyle: BallotStyle = {
    ...baseElection.ballotStyles[0]!,
    id: '1-NP_en',
    groupId: nonPartisanGroupId,
    languages: ['en'],
    partyId: undefined,
  };

  const electionDefinition = createElectionDefinition({
    ...baseElection,
    ballotStyles: [...baseElection.ballotStyles, nonPartisanBallotStyle],
    primaryType: 'closed',
  });

  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  function mockCvr(config: {
    ballotStyleGroupId: string;
    multiplier: number;
  }): MockCastVoteRecordFile[number] {
    return {
      batchId: 'batch-1',
      scannerId: 'scanner-1',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: {},
      card: { type: 'bmd' },
      ...config,
    };
  }

  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile: [
      mockCvr({ ballotStyleGroupId: '1M', multiplier: 2 }),
      mockCvr({ ballotStyleGroupId: nonPartisanGroupId, multiplier: 3 }),
    ],
    store,
    pollingPlaceId: 'polling-place-1',
  });

  const iterable = generateBallotCountReportCsv({
    store,
    groupBy: { groupByBallotStyle: true },
    includeSheetCounts: false,
    filename: mockFileName(),
  });
  const { headers, rows } = parseCsv(await iterableToString(iterable));

  expect(headers).toEqual(['Party', 'Party ID', 'Ballot Style ID', 'Total']);
  expect(find(rows, (r) => r['Ballot Style ID'] === '1M')).toEqual({
    Party: 'Mammal',
    'Party ID': '0',
    'Ballot Style ID': '1M',
    Total: '2',
  });

  expect(
    find(rows, (r) => r['Ballot Style ID'] === nonPartisanGroupId)
  ).toEqual({
    Party: 'No Party',
    'Party ID': '',
    'Ballot Style ID': nonPartisanGroupId,
    Total: '3',
  });
});

test('includes rows for empty but known result groups', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const fixtures = electionTwoPartyPrimaryFixtures;
  const electionDefinition = fixtures.readElectionDefinition();

  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });

  store.setCurrentElectionId(importResult.unsafeUnwrap().electionId);

  // no CVRs, so all groups should be empty
  const iterable = generateBallotCountReportCsv({
    store,
    filter: {},
    groupBy: { groupByPrecinct: true },
    includeSheetCounts: false,
    filename: mockFileName(),
  });
  const fileContents = await iterableToString(iterable);
  const { rows } = parseCsv(fileContents);

  find(rows, (r) => r['Precinct'] === 'Precinct 1');
  find(rows, (r) => r['Precinct'] === 'Precinct 2');
});

test('does not include results groups when they are excluded by the filter', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();

  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });

  store.setCurrentElectionId(importResult.unsafeUnwrap().electionId);

  // grouping on voting method should include both precinct and absentee rows
  const byVotingMethodIterable = generateBallotCountReportCsv({
    store,
    groupBy: { groupByVotingMethod: true },
    includeSheetCounts: false,
    filename: mockFileName(),
  });
  const byVotingMethodFileContents = await iterableToString(
    byVotingMethodIterable
  );
  const { rows: byVotingMethodRows } = parseCsv(byVotingMethodFileContents);
  expect(
    byVotingMethodRows.some((r) => r['Voting Method'] === 'Absentee')
  ).toBeTruthy();
  expect(
    byVotingMethodRows.some((r) => r['Voting Method'] === 'Precinct')
  ).toBeTruthy();

  // but if we add on a filter that excludes absentee, absentee rows should not be included
  const precinctIterable = generateBallotCountReportCsv({
    store,
    groupBy: { groupByVotingMethod: true },
    filter: { votingMethods: ['precinct'] },
    includeSheetCounts: false,
    filename: mockFileName(),
  });
  const precinctFileContests = await iterableToString(precinctIterable);
  const { rows: precinctRows } = parseCsv(precinctFileContests);
  expect(
    precinctRows.some((r) => r['Voting Method'] === 'Absentee')
  ).toBeFalsy();
  expect(
    precinctRows.some((r) => r['Voting Method'] === 'Precinct')
  ).toBeTruthy();
});

test('excludes Manual column if no manual data exists', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();

  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });

  store.setCurrentElectionId(importResult.unsafeUnwrap().electionId);

  // no CVRs, so all groups should be empty
  const iterable = generateBallotCountReportCsv({
    store,
    filter: {},
    groupBy: { groupByPrecinct: true },
    includeSheetCounts: false,
    filename: mockFileName(),
  });
  const fileContents = await iterableToString(iterable);
  const { headers } = parseCsv(fileContents);

  expect(headers).not.toContain('Manual');
});

test('can include sheet counts', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionFamousNames2021Fixtures.makeMultiSheetElectionDefinition();

  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  store.setCurrentElectionId(electionId);

  // add some mock cast vote records with one vote each
  const mockCastVoteRecordAttributes = {
    ballotStyleGroupId: '1-1' as BallotStyleGroupId,
    batchId: 'batch-1',
    scannerId: 'scanner-1',
    votingMethod: 'precinct',
    votes: {},
  } as const;

  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    {
      ...mockCastVoteRecordAttributes,
      precinctId: '20',
      card: { type: 'bmd' },
      multiplier: 3,
    },
    {
      ...mockCastVoteRecordAttributes,
      precinctId: '20',
      card: { type: 'hmpb', sheetNumber: 1 },
      multiplier: 12,
    },
    {
      ...mockCastVoteRecordAttributes,
      precinctId: '20',
      card: { type: 'hmpb', sheetNumber: 2 },
      multiplier: 10,
    },
    {
      ...mockCastVoteRecordAttributes,
      precinctId: '20',
      card: { type: 'hmpb', sheetNumber: 3 },
      multiplier: 7,
    },
    {
      ...mockCastVoteRecordAttributes,
      ballotStyleGroupId: '1-4',
      precinctId: '23',
      card: { type: 'bmd' },
      multiplier: 9,
    },
    {
      ...mockCastVoteRecordAttributes,
      ballotStyleGroupId: '1-4',
      precinctId: '23',
      card: { type: 'hmpb', sheetNumber: 1 },
      multiplier: 11,
    },
    {
      ...mockCastVoteRecordAttributes,
      ballotStyleGroupId: '1-4',
      precinctId: '23',
      card: { type: 'hmpb', sheetNumber: 2 },
      multiplier: 11,
    },
    {
      ...mockCastVoteRecordAttributes,
      ballotStyleGroupId: '1-4',
      precinctId: '23',
      card: { type: 'hmpb', sheetNumber: 3 },
      multiplier: 10,
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile,
    store,
    pollingPlaceId: 'polling-place-1',
  });

  const iterable = generateBallotCountReportCsv({
    store,
    groupBy: { groupByPrecinct: true },
    includeSheetCounts: true,
    filename: mockFileName(),
  });
  const fileContents = await iterableToString(iterable);
  const { headers, rows } = parseCsv(fileContents);
  expect(headers).toEqual([
    'Precinct',
    'Precinct ID',
    'Scanned',
    'Scanned Sheet 2',
    'Scanned Sheet 3',
    'Total',
  ]);

  expect(rows).toEqual([
    {
      Scanned: '0',
      'Scanned Sheet 2': '0',
      'Scanned Sheet 3': '0',
      Precinct: 'East Lincoln',
      'Precinct ID': '21',
      Total: '0',
    },
    {
      Scanned: '20',
      'Scanned Sheet 2': '11',
      'Scanned Sheet 3': '10',
      Precinct: 'North Lincoln',
      'Precinct ID': '23',
      Total: '20',
    },
    {
      Scanned: '0',
      'Scanned Sheet 2': '0',
      'Scanned Sheet 3': '0',
      Precinct: 'South Lincoln',
      'Precinct ID': '22',
      Total: '0',
    },
    {
      Scanned: '15',
      'Scanned Sheet 2': '10',
      'Scanned Sheet 3': '7',
      Precinct: 'West Lincoln',
      'Precinct ID': '20',
      Total: '15',
    },
  ]);
});
