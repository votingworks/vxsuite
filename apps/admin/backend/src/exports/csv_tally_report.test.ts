import { expect, test } from 'vitest';
import {
  electionCombinedBallotPrimaryFixtures,
  electionTwoPartyPrimaryFixtures,
  makeTemporaryDirectory,
  readElectionGeneralDefinition,
} from '@votingworks/fixtures';
import {
  type BallotStyle,
  type BallotStyleGroupId,
  type ContestId,
  formatBallotHash,
} from '@votingworks/types';
import { find, range } from '@votingworks/basics';
import { buildManualResultsFixture } from '@votingworks/utils';
import { createElectionDefinition } from '@votingworks/test-utils';
import {
  type MockCastVoteRecordFile,
  addMockCvrFileToStore,
} from '../../test/mock_cvr_file.ts';
import {
  type CsvTallyReportFilter,
  type CsvTallyReportGroupBy,
  generateTallyReportCsv,
} from './csv_tally_report.ts';
import { iterableToString, mockFileName, parseCsv } from '../../test/csv.ts';
import { Store } from '../store.ts';
import { convertFrontendFilter } from '../util/filters.ts';
import { writeTempElectionZip } from '../../test/app.ts';

test('uses appropriate headers', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { ballotHash } = electionDefinition;
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  // add some mock cast vote records with one vote each
  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    {
      ballotStyleGroupId: '1M',
      batchId: 'batch-1',
      scannerId: 'scanner-1',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: { fishing: ['ban-fishing'] },
      card: { type: 'bmd' },
      multiplier: 1,
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile,
    store,
    pollingPlaceId: 'precinct-1-polling-place',
  });

  const SHARED_HEADERS = [
    'Contest',
    'Contest ID',
    'Selection',
    'Selection ID',
    'Total Votes',
  ];

  const SHARED_ROW_VALUES: Record<string, string> = {
    'Precinct ID': 'precinct-1',
    Precinct: 'Precinct 1',
    'Ballot Style ID': '1M',
    Party: 'Mammal',
    'Party ID': '0',
    'Voting Method': 'Precinct',
    'Polling Place': 'Precinct 1',
    'Polling Place ID': 'precinct-1-polling-place',
    Batch: 'Batch batch-1',
    'Batch ID': 'batch-1',
    'Scanner ID': 'scanner-1',
    Contest: 'Ballot Measure 3',
    'Contest ID': 'fishing',
    Selection: 'YES',
    'Selection ID': 'ban-fishing',
    'Total Votes': '1',
  };

  const testCases: Array<{
    filter?: CsvTallyReportFilter;
    groupBy?: CsvTallyReportGroupBy;
    additionalHeaders: string[];
    additionalRowAttributes?: Record<string, string>;
  }> = [
    // single groupings
    {
      groupBy: { groupByPrecinct: true },
      additionalHeaders: ['Precinct', 'Precinct ID'],
    },
    {
      groupBy: { groupByBallotStyle: true },
      additionalHeaders: ['Party', 'Party ID', 'Ballot Style ID'],
    },
    {
      groupBy: { groupByVotingMethod: true },
      additionalHeaders: ['Voting Method'],
    },
    {
      groupBy: { groupByPollingPlace: true },
      additionalHeaders: ['Polling Place', 'Polling Place ID'],
    },
    {
      groupBy: { groupByScanner: true },
      additionalHeaders: ['Scanner ID'],
    },
    {
      groupBy: { groupByBatch: true },
      additionalHeaders: ['Scanner ID', 'Batch', 'Batch ID'],
    },
    // redundant multiple groupings
    {
      groupBy: { groupByScanner: true, groupByBatch: true },
      additionalHeaders: ['Scanner ID', 'Batch', 'Batch ID'],
    },
    // multiple groupings
    {
      groupBy: { groupByPrecinct: true, groupByVotingMethod: true },
      additionalHeaders: ['Precinct', 'Precinct ID', 'Voting Method'],
    },
    // single filters
    {
      filter: { ballotStyleGroupIds: ['1M'] as BallotStyleGroupId[] },
      additionalHeaders: ['Party', 'Party ID', 'Ballot Style ID'],
    },
    {
      filter: { pollingPlaceIds: ['precinct-1-polling-place'] },
      additionalHeaders: ['Polling Place', 'Polling Place ID'],
    },
    {
      filter: { scannerIds: ['scanner-1'] },
      additionalHeaders: ['Scanner ID'],
    },
    {
      filter: { batchIds: ['batch-1'] },
      additionalHeaders: ['Scanner ID', 'Batch', 'Batch ID'],
    },
    // multi-filters requiring multi-value columns
    {
      filter: { precinctIds: ['precinct-1', 'precinct-2'] },
      additionalHeaders: ['Included Precincts'],
      additionalRowAttributes: {
        'Included Precincts': 'Precinct 1, Precinct 2',
      },
    },
    {
      filter: { votingMethods: ['absentee', 'precinct'] },
      additionalHeaders: ['Included Voting Methods'],
      additionalRowAttributes: {
        'Included Voting Methods': 'Absentee, Precinct',
      },
    },
    {
      filter: { ballotStyleGroupIds: ['1M', '2F'] as BallotStyleGroupId[] },
      additionalHeaders: ['Included Ballot Styles'],
      additionalRowAttributes: {
        'Included Ballot Styles': '1M, 2F',
      },
    },
    {
      filter: {
        pollingPlaceIds: [
          'precinct-1-polling-place',
          'precinct-2-polling-place',
        ],
      },
      additionalHeaders: ['Included Polling Places'],
      additionalRowAttributes: {
        'Included Polling Places': 'Precinct 1, Precinct 2',
      },
    },
    {
      filter: { batchIds: ['batch-1', 'batch-2'] },
      additionalHeaders: ['Included Batches'],
      additionalRowAttributes: {
        'Included Batches': 'batch-1, batch-2',
      },
    },
    {
      filter: { scannerIds: ['scanner-1', 'scanner-2'] },
      additionalHeaders: ['Included Scanners'],
      additionalRowAttributes: {
        'Included Scanners': 'scanner-1, scanner-2',
      },
    },
    // multi-filter broken up by grouping
    {
      filter: { precinctIds: ['precinct-1', 'precinct-2'] },
      groupBy: { groupByPrecinct: true },
      additionalHeaders: ['Precinct', 'Precinct ID'],
    },
    // miscellaneous combinations
    {
      filter: { precinctIds: ['precinct-1'] },
      groupBy: { groupByVotingMethod: true },
      additionalHeaders: ['Precinct', 'Precinct ID', 'Voting Method'],
    },
    {
      filter: { votingMethods: ['precinct'] },
      groupBy: { groupByPrecinct: true },
      additionalHeaders: ['Precinct', 'Precinct ID', 'Voting Method'],
    },
    {
      filter: {
        precinctIds: ['precinct-1', 'precinct-2'],
        votingMethods: ['precinct'],
      },
      groupBy: { groupByBallotStyle: true },
      additionalHeaders: [
        'Party',
        'Party ID',
        'Ballot Style ID',
        'Voting Method',
        'Included Precincts',
      ],
      additionalRowAttributes: {
        'Included Precincts': 'Precinct 1, Precinct 2',
      },
    },
  ];

  for (const testCase of testCases) {
    const iterable = generateTallyReportCsv({
      store,
      filter: testCase.filter,
      groupBy: testCase.groupBy,
      filename: mockFileName(),
    });
    const fileContents = await iterableToString(iterable);
    const { metadata, headers, rows } = parseCsv(fileContents);
    expect(metadata).toEqual({
      title: 'test-file-name',
      ballotHash: formatBallotHash(ballotHash),
    });
    expect(headers).toEqual([...testCase.additionalHeaders, ...SHARED_HEADERS]);

    const row = find(
      rows,
      (r) => r['Total Votes'] === '1' && r['Selection ID'] === 'ban-fishing'
    );
    const expectedAttributes: Record<string, string> = {
      ...SHARED_ROW_VALUES,
      ...(testCase.additionalRowAttributes || {}),
    };
    for (const [header, value] of Object.entries(row)) {
      expect(value).toEqual(expectedAttributes[header]);
    }
  }
});

test('includes rows for empty but known result groups', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  // no CVRs, so all groups should be empty
  const iterable = generateTallyReportCsv({
    store,
    filter: {},
    groupBy: { groupByPrecinct: true },
    filename: mockFileName(),
  });
  const fileContents = await iterableToString(iterable);
  const { rows } = parseCsv(fileContents);

  find(rows, (r) => r['Precinct'] === 'Precinct 1');
  find(rows, (r) => r['Precinct'] === 'Precinct 2');
});

test('included contests are specific to each results group', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  const iterable = generateTallyReportCsv({
    store,
    filter: {},
    groupBy: { groupByBallotStyle: true },
    filename: mockFileName(),
  });
  const fileContents = await iterableToString(iterable);
  const { rows } = parseCsv(fileContents);

  function rowExists(contestId: string, ballotStyleGroupId: string) {
    return rows.some(
      (r) =>
        r['Contest ID'] === contestId &&
        r['Ballot Style ID'] === ballotStyleGroupId
    );
  }

  // mammal ballot style entries should include mammal and nonpartisan contests, but not fish
  expect(rowExists('best-animal-mammal', '1M')).toBeTruthy();
  expect(rowExists('fishing', '1M')).toBeTruthy();
  expect(rowExists('best-animal-fish', '1M')).toBeFalsy();

  // fish ballot style entries should include fish and nonpartisan contests, but not mammal
  expect(rowExists('best-animal-mammal', '2F')).toBeFalsy();
  expect(rowExists('fishing', '2F')).toBeTruthy();
  expect(rowExists('best-animal-fish', '2F')).toBeTruthy();
});

test('included contests are restricted by the overall export filter', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  const iterable = generateTallyReportCsv({
    store,
    filter: { ballotStyleGroupIds: ['1M'] as BallotStyleGroupId[] },
    filename: mockFileName(),
  });
  const fileContents = await iterableToString(iterable);
  const { rows } = parseCsv(fileContents);

  function rowExists(contestId: string) {
    return rows.some((r) => r['Contest ID'] === contestId);
  }

  // should include mammal and nonpartisan contests, but not fish
  expect(rowExists('best-animal-mammal')).toBeTruthy();
  expect(rowExists('fishing')).toBeTruthy();
  expect(rowExists('best-animal-fish')).toBeFalsy();
});

test('only includes nonpartisan contests in nonpartisan closed primary ballot groups', async () => {
  const baseElection = electionTwoPartyPrimaryFixtures.readElection();

  const nonPartisanBallotStyle: BallotStyle = {
    ...baseElection.ballotStyles[0]!,
    id: '1-NP_en',
    groupId: '1-NP',
    languages: ['en'],
    partyId: undefined,
  };

  const electionDefinition = createElectionDefinition({
    ...baseElection,
    ballotStyles: [...baseElection.ballotStyles, nonPartisanBallotStyle],
    primaryType: 'closed',
  });

  const store = Store.memoryStore(makeTemporaryDirectory());
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  const iterable = generateTallyReportCsv({
    store,
    filter: {},
    groupBy: { groupByBallotStyle: true },
    filename: mockFileName(),
  });
  const fileContents = await iterableToString(iterable);
  const { rows } = parseCsv(fileContents);

  function findRowWith(contestId: string, ballotStyleGroupId: string) {
    return rows.find(
      (r) =>
        r['Contest ID'] === contestId &&
        r['Ballot Style ID'] === ballotStyleGroupId
    );
  }

  const nonPartisanGroupId = nonPartisanBallotStyle.groupId;
  const nonPartisanRow = findRowWith('fishing', nonPartisanGroupId);
  expect(nonPartisanRow).toBeTruthy();
  expect(nonPartisanRow!['Party']).toEqual('No Party');

  // [TODO] Assert falsy instead, once report generation logic has been updated.
  expect(findRowWith('best-animal-mammal', nonPartisanGroupId)).toBeTruthy();
  expect(findRowWith('best-animal-fish', nonPartisanGroupId)).toBeTruthy();
});

test('does not include results groups when they are excluded by the filter', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  // grouping on voting method should include both precinct and absentee rows
  const byVotingMethodIterable = generateTallyReportCsv({
    store,
    groupBy: { groupByVotingMethod: true },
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
  const precinctIterable = generateTallyReportCsv({
    store,
    groupBy: { groupByVotingMethod: true },
    filter: { votingMethods: ['precinct'] },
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

test('incorporates manual data', async () => {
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
  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    {
      ballotStyleGroupId: '1M',
      batchId: 'batch-1',
      scannerId: 'scanner-1',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: {
        'zoo-council-mammal': ['lion', 'kangaroo', 'elephant'],
        fishing: ['ban-fishing'],
      },
      card: { type: 'bmd' },
      multiplier: 1,
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile,
    store,
    pollingPlaceId: 'polling-place-1',
  });

  store.setManualResults({
    electionId,
    precinctId: 'precinct-1',
    ballotStyleGroupId: '1M',
    votingMethod: 'absentee',
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 20,
      contestResultsSummaries: {
        'zoo-council-mammal': {
          type: 'candidate',
          ballots: 20,
          overvotes: 3,
          undervotes: 42,
          officialOptionTallies: {
            lion: 10,
            kangaroo: 5,
          },
        },
        fishing: {
          type: 'yesno',
          ballots: 20,
          undervotes: 6,
          overvotes: 4,
          yesTally: 1,
          noTally: 9,
        },
      },
    }),
  });

  const iterable = generateTallyReportCsv({
    store,
    filename: mockFileName(),
  });
  const fileContents = await iterableToString(iterable);
  const { rows } = parseCsv(fileContents);
  expect(
    rows
      .filter((r) => r['Contest ID'] === 'zoo-council-mammal')
      .map((row) => [
        row['Selection ID'],
        row['Manual Votes'],
        row['Scanned Votes'],
        row['Total Votes'],
      ])
  ).toEqual([
    ['zebra', '0', '0', '0'],
    ['lion', '10', '1', '11'],
    ['kangaroo', '5', '1', '6'],
    ['elephant', '0', '1', '1'],
    ['overvotes', '3', '0', '3'],
    ['undervotes', '42', '0', '42'],
    ['ballots-cast', '20', '1', '21'],
  ]);

  expect(
    rows
      .filter((r) => r['Contest ID'] === 'fishing')
      .map((row) => [
        row['Selection ID'],
        row['Manual Votes'],
        row['Scanned Votes'],
        row['Total Votes'],
      ])
  ).toEqual([
    ['ban-fishing', '1', '1', '2'],
    ['allow-fishing', '9', '0', '9'],
    ['regulate-fishing', '0', '0', '0'],
    ['overvotes', '4', '0', '4'],
    ['undervotes', '6', '0', '6'],
    ['ballots-cast', '20', '1', '21'],
  ]);
});

test('includes regulate-fishing row when votes include the third yesno option', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    {
      ballotStyleGroupId: '1M',
      batchId: 'batch-1',
      scannerId: 'scanner-1',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: { fishing: ['regulate-fishing'] },
      card: { type: 'bmd' },
      multiplier: 3,
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile,
    store,
    pollingPlaceId: 'polling-place-1',
  });

  const iterable = generateTallyReportCsv({
    store,
    filename: mockFileName(),
  });
  const fileContents = await iterableToString(iterable);
  const { rows } = parseCsv(fileContents);
  expect(
    rows
      .filter((r) => r['Contest ID'] === 'fishing')
      .map((row) => [row['Selection ID'], row['Total Votes']])
  ).toEqual([
    ['ban-fishing', '0'],
    ['allow-fishing', '0'],
    ['regulate-fishing', '3'],
    ['overvotes', '0'],
    ['undervotes', '0'],
    ['ballots-cast', '3'],
  ]);
});

test('includes regulate-fishing in manual results when manual tallies set for the third yesno option', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  store.setManualResults({
    electionId,
    precinctId: 'precinct-1',
    ballotStyleGroupId: '1M',
    votingMethod: 'absentee',
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 7,
      contestResultsSummaries: {
        fishing: {
          type: 'yesno',
          ballots: 7,
          undervotes: 0,
          overvotes: 0,
          optionTallies: {
            'regulate-fishing': 7,
          },
        },
      },
    }),
  });

  const iterable = generateTallyReportCsv({
    store,
    filename: mockFileName(),
  });
  const fileContents = await iterableToString(iterable);
  const { rows } = parseCsv(fileContents);
  expect(
    rows
      .filter((r) => r['Contest ID'] === 'fishing')
      .map((row) => [
        row['Selection ID'],
        row['Manual Votes'],
        row['Total Votes'],
      ])
  ).toEqual([
    ['ban-fishing', '0', '0'],
    ['allow-fishing', '0', '0'],
    ['regulate-fishing', '7', '7'],
    ['overvotes', '0', '0'],
    ['undervotes', '0', '0'],
    ['ballots-cast', '7', '7'],
  ]);
});

test('separate rows for manual data when grouping by an incompatible dimension', async () => {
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
  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    {
      ballotStyleGroupId: '1M',
      batchId: 'batch-1',
      scannerId: 'scanner-1',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: {
        fishing: ['ban-fishing'],
      },
      card: { type: 'bmd' },
      multiplier: 1,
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
    votingMethod: 'absentee',
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 20,
      contestResultsSummaries: {
        fishing: {
          type: 'yesno',
          ballots: 1,
          undervotes: 0,
          overvotes: 0,
          yesTally: 1,
          noTally: 0,
        },
      },
    }),
  });

  // results should be same for these two groupings
  for (const groupBy of [
    { groupByBatch: true },
    { groupByBatch: true, groupByScanner: true },
  ]) {
    const iterable = generateTallyReportCsv({
      store,
      groupBy,
      filename: mockFileName(),
    });

    const fileContents = await iterableToString(iterable);
    const { rows } = parseCsv(fileContents);
    expect(
      rows
        .filter((r) => r['Contest ID'] === 'fishing')
        .map((row) => [
          row['Batch'],
          row['Batch ID'],
          row['Scanner ID'],
          row['Selection ID'],
          row['Manual Votes'],
          row['Scanned Votes'],
          row['Total Votes'],
        ])
    ).toEqual([
      ['Batch batch-1', 'batch-1', 'scanner-1', 'ban-fishing', '0', '1', '1'],
      ['Batch batch-1', 'batch-1', 'scanner-1', 'allow-fishing', '0', '0', '0'],
      [
        'Batch batch-1',
        'batch-1',
        'scanner-1',
        'regulate-fishing',
        '0',
        '0',
        '0',
      ],
      ['Batch batch-1', 'batch-1', 'scanner-1', 'overvotes', '0', '0', '0'],
      ['Batch batch-1', 'batch-1', 'scanner-1', 'undervotes', '0', '0', '0'],
      ['Batch batch-1', 'batch-1', 'scanner-1', 'ballots-cast', '0', '1', '1'],
      [
        'Manual Tallies',
        'NO_BATCH__MANUAL',
        'NO_SCANNER__MANUAL',
        'ban-fishing',
        '1',
        '0',
        '1',
      ],
      [
        'Manual Tallies',
        'NO_BATCH__MANUAL',
        'NO_SCANNER__MANUAL',
        'allow-fishing',
        '0',
        '0',
        '0',
      ],
      [
        'Manual Tallies',
        'NO_BATCH__MANUAL',
        'NO_SCANNER__MANUAL',
        'regulate-fishing',
        '0',
        '0',
        '0',
      ],
      [
        'Manual Tallies',
        'NO_BATCH__MANUAL',
        'NO_SCANNER__MANUAL',
        'overvotes',
        '0',
        '0',
        '0',
      ],
      [
        'Manual Tallies',
        'NO_BATCH__MANUAL',
        'NO_SCANNER__MANUAL',
        'undervotes',
        '0',
        '0',
        '0',
      ],
      [
        'Manual Tallies',
        'NO_BATCH__MANUAL',
        'NO_SCANNER__MANUAL',
        'ballots-cast',
        '1',
        '0',
        '1',
      ],
    ]);
  }

  const iterable = generateTallyReportCsv({
    store,
    groupBy: { groupByScanner: true },
    filename: mockFileName(),
  });

  const fileContents = await iterableToString(iterable);
  const { rows } = parseCsv(fileContents);
  expect(
    rows
      .filter((r) => r['Contest ID'] === 'fishing')
      .map((row) => [
        row['Scanner ID'],
        row['Selection ID'],
        row['Manual Votes'],
        row['Scanned Votes'],
        row['Total Votes'],
      ])
  ).toEqual([
    ['scanner-1', 'ban-fishing', '0', '1', '1'],
    ['scanner-1', 'allow-fishing', '0', '0', '0'],
    ['scanner-1', 'regulate-fishing', '0', '0', '0'],
    ['scanner-1', 'overvotes', '0', '0', '0'],
    ['scanner-1', 'undervotes', '0', '0', '0'],
    ['scanner-1', 'ballots-cast', '0', '1', '1'],
    ['NO_SCANNER__MANUAL', 'ban-fishing', '1', '0', '1'],
    ['NO_SCANNER__MANUAL', 'allow-fishing', '0', '0', '0'],
    ['NO_SCANNER__MANUAL', 'regulate-fishing', '0', '0', '0'],
    ['NO_SCANNER__MANUAL', 'overvotes', '0', '0', '0'],
    ['NO_SCANNER__MANUAL', 'undervotes', '0', '0', '0'],
    ['NO_SCANNER__MANUAL', 'ballots-cast', '1', '0', '1'],
  ]);

  const { rows: pollingPlaceRows } = parseCsv(
    await iterableToString(
      generateTallyReportCsv({
        store,
        groupBy: { groupByPollingPlace: true },
        filename: mockFileName(),
      })
    )
  );
  expect(
    pollingPlaceRows
      .filter((r) => r['Selection ID'] === 'ban-fishing')
      .map((row) => [
        row['Polling Place'],
        row['Polling Place ID'],
        row['Manual Votes'],
        row['Scanned Votes'],
        row['Total Votes'],
      ])
  ).toEqual([
    ['Precinct 1', 'precinct-1-polling-place', '0', '1', '1'],
    ['Manual Tallies', 'NO_POLLING_PLACE__MANUAL', '1', '0', '1'],
  ]);
});

test('ballots cast rows reflect per-contest ballot counts across ballot styles', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  // 3 CVRs on mammal ballot style, 1 CVR on fish ballot style
  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    {
      ballotStyleGroupId: '1M',
      batchId: 'batch-1',
      scannerId: 'scanner-1',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: { 'best-animal-mammal': ['horse'], fishing: ['ban-fishing'] },
      card: { type: 'bmd' },
      multiplier: 3,
    },
    {
      ballotStyleGroupId: '2F',
      batchId: 'batch-1',
      scannerId: 'scanner-1',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: { 'best-animal-fish': ['seahorse'], fishing: ['ban-fishing'] },
      card: { type: 'bmd' },
      multiplier: 1,
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile,
    store,
    pollingPlaceId: 'polling-place-1',
  });

  const iterable = generateTallyReportCsv({
    store,
    filename: mockFileName(),
  });
  const fileContents = await iterableToString(iterable);
  const { rows } = parseCsv(fileContents);

  function getBallotsCast(contestId: string): string | undefined {
    return rows.find(
      (r) =>
        r['Contest ID'] === contestId && r['Selection ID'] === 'ballots-cast'
    )?.['Total Votes'];
  }

  // mammal-only contest: 3 ballots (only 1M ballot style)
  expect(getBallotsCast('best-animal-mammal')).toEqual('3');
  // fish-only contest: 1 ballot (only 2F ballot style)
  expect(getBallotsCast('best-animal-fish')).toEqual('1');
  // non-partisan contest on both styles: 4 ballots
  expect(getBallotsCast('fishing')).toEqual('4');
});

test('filter reduced to no values exports a CSV with no rows', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition = readElectionGeneralDefinition();
  const { election } = electionDefinition;
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile: [
      {
        ballotStyleGroupId: '12',
        batchId: 'batch-1',
        scannerId: 'scanner-1',
        precinctId: '23',
        votingMethod: 'precinct',
        votes: {},
        card: { type: 'bmd' },
        multiplier: 3,
      },
    ],
    store,
    pollingPlaceId: '23-polling-place',
  });

  // District 2 is served only by ballot style 12, so combining it with ballot
  // style 5 leaves no ballot styles at all. The report matches nothing, which
  // must export cleanly rather than being mistaken for a single-value filter.
  const filter = convertFrontendFilter(
    {
      districtIds: ['district-2'],
      ballotStyleGroupIds: ['5'] as BallotStyleGroupId[],
    },
    election
  );
  expect(filter).toEqual({ ballotStyleGroupIds: [] });

  const fileContents = await iterableToString(
    generateTallyReportCsv({ store, filter, filename: mockFileName() })
  );
  const { headers, rows } = parseCsv(fileContents);

  expect(rows).toEqual([]);
  expect(headers).toEqual([
    'Included Ballot Styles',
    'Contest',
    'Contest ID',
    'Selection',
    'Selection ID',
    'Total Votes',
  ]);
});

function getContestTotals(
  rows: Array<{ [header: string]: string }>,
  contestId: ContestId
) {
  return rows
    .filter((r) => r['Contest ID'] === contestId)
    .map((r) => r['Total Votes']);
}

test('redacts contests below the minimum ballot count', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile: [
      {
        ballotStyleGroupId: '1M',
        batchId: 'batch-1',
        scannerId: 'scanner-1',
        precinctId: 'precinct-1',
        votingMethod: 'precinct',
        votes: {
          'zoo-council-mammal': ['lion', 'kangaroo', 'elephant'],
        },
        card: { type: 'bmd' },
        multiplier: 1,
      },
    ],
    store,
    pollingPlaceId: 'polling-place-1',
  });
  const writeInCandidate = store.addWriteInCandidate({
    electionId,
    contestId: 'zoo-council-mammal',
    name: 'Giraffe',
  });
  store.setManualResults({
    electionId,
    precinctId: 'precinct-1',
    ballotStyleGroupId: '1M',
    votingMethod: 'absentee',
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 4,
      contestResultsSummaries: {
        'zoo-council-mammal': {
          type: 'candidate',
          ballots: 4,
          officialOptionTallies: { lion: 3 },
          writeInOptionTallies: {
            [writeInCandidate.id]: { name: writeInCandidate.name, tally: 1 },
          },
        },
      },
    }),
  });

  async function getZooCouncilRows(
    precinct: string,
    redactBelowBallotCount?: number
  ) {
    const fileContents = await iterableToString(
      generateTallyReportCsv({
        store,
        groupBy: { groupByPrecinct: true },
        filename: mockFileName(),
        redactBelowBallotCount,
      })
    );
    return parseCsv(fileContents)
      .rows.filter(
        (r) =>
          r['Contest ID'] === 'zoo-council-mammal' && r['Precinct'] === precinct
      )
      .map((row) => [
        row['Selection ID'],
        row['Selection'],
        row['Manual Votes'],
        row['Scanned Votes'],
        row['Total Votes'],
      ]);
  }

  expect(await getZooCouncilRows('Precinct 1', 5)).toEqual([
    ['zebra', 'Zebra', '0', '0', '0'],
    ['lion', 'Lion', '3', '1', '4'],
    ['kangaroo', 'Kangaroo', '0', '1', '1'],
    ['elephant', 'Elephant', '0', '1', '1'],
    [writeInCandidate.id, 'Giraffe (Write-In)', '1', '0', '1'],
    ['overvotes', 'Overvotes', '0', '0', '0'],
    ['undervotes', 'Undervotes', '0', '0', '0'],
    ['ballots-cast', 'Ballots Cast', '4', '1', '5'],
  ]);

  const redacted = ['REDACTED', 'REDACTED', 'REDACTED'];
  expect(await getZooCouncilRows('Precinct 1', 6)).toEqual([
    ['zebra', 'Zebra', ...redacted],
    ['lion', 'Lion', ...redacted],
    ['kangaroo', 'Kangaroo', ...redacted],
    ['elephant', 'Elephant', ...redacted],
    ['write-in', 'Write-In', ...redacted],
    ['overvotes', 'Overvotes', ...redacted],
    ['undervotes', 'Undervotes', ...redacted],
    ['ballots-cast', 'Ballots Cast', '4', '1', '5'],
  ]);
  expect(await getZooCouncilRows('Precinct 2', 6)).toEqual([
    ['zebra', 'Zebra', '0', '0', '0'],
    ['lion', 'Lion', '0', '0', '0'],
    ['kangaroo', 'Kangaroo', '0', '0', '0'],
    ['elephant', 'Elephant', '0', '0', '0'],
    ['overvotes', 'Overvotes', '0', '0', '0'],
    ['undervotes', 'Undervotes', '0', '0', '0'],
    ['ballots-cast', 'Ballots Cast', '0', '0', '0'],
  ]);
});

test('does not redact contests with no ballots', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition = readElectionGeneralDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  const fileContents = await iterableToString(
    generateTallyReportCsv({
      store,
      filename: mockFileName(),
      redactBelowBallotCount: 10,
    })
  );
  const { rows } = parseCsv(fileContents);
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((row) => row['Total Votes'] === '0')).toEqual(true);
});

test('redacts partisan and nonpartisan primary contests by their own ballot counts', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile: [
      {
        ballotStyleGroupId: '1M',
        batchId: 'batch-1',
        scannerId: 'scanner-1',
        precinctId: 'precinct-1',
        votingMethod: 'precinct',
        votes: { 'best-animal-mammal': ['horse'], fishing: ['ban-fishing'] },
        card: { type: 'bmd' },
        multiplier: 3,
      },
      {
        ballotStyleGroupId: '2F',
        batchId: 'batch-1',
        scannerId: 'scanner-1',
        precinctId: 'precinct-1',
        votingMethod: 'precinct',
        votes: { 'best-animal-fish': ['seahorse'], fishing: ['allow-fishing'] },
        card: { type: 'bmd' },
        multiplier: 15,
      },
    ],
    store,
    pollingPlaceId: 'polling-place-1',
  });

  const { rows } = parseCsv(
    await iterableToString(
      generateTallyReportCsv({
        store,
        filename: mockFileName(),
        redactBelowBallotCount: 10,
      })
    )
  );
  expect(getContestTotals(rows, 'best-animal-mammal')).toEqual([
    ...range(0, 5).map(() => 'REDACTED'),
    '3',
  ]);
  expect(getContestTotals(rows, 'best-animal-fish')).toEqual([
    '15',
    '0',
    '0',
    '0',
    '15',
  ]);
  expect(getContestTotals(rows, 'fishing')).toEqual([
    '3',
    '15',
    '0',
    '0',
    '0',
    '18',
  ]);
});

test('redacts primary contests per precinct, including manual-only precincts', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile: [
      {
        ballotStyleGroupId: '1M',
        batchId: 'batch-1',
        scannerId: 'scanner-1',
        precinctId: 'precinct-1',
        votingMethod: 'precinct',
        votes: { 'best-animal-mammal': ['horse'] },
        card: { type: 'bmd' },
        multiplier: 3,
      },
      {
        ballotStyleGroupId: '2F',
        batchId: 'batch-1',
        scannerId: 'scanner-1',
        precinctId: 'precinct-1',
        votingMethod: 'precinct',
        votes: { 'best-animal-fish': ['seahorse'] },
        card: { type: 'bmd' },
        multiplier: 15,
      },
    ],
    store,
    pollingPlaceId: 'polling-place-1',
  });
  store.setManualResults({
    electionId,
    precinctId: 'precinct-2',
    ballotStyleGroupId: '2F',
    votingMethod: 'absentee',
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 4,
      contestResultsSummaries: {
        'best-animal-fish': {
          type: 'candidate',
          ballots: 4,
          officialOptionTallies: { seahorse: 4 },
        },
        fishing: { type: 'yesno', ballots: 4, yesTally: 4, noTally: 0 },
      },
    }),
  });

  const { rows } = parseCsv(
    await iterableToString(
      generateTallyReportCsv({
        store,
        groupBy: { groupByPrecinct: true },
        filename: mockFileName(),
        redactBelowBallotCount: 10,
      })
    )
  );
  function getVoteCells(precinct: string, contestId: string) {
    return rows
      .filter(
        (r) =>
          r['Precinct'] === precinct &&
          r['Contest ID'] === contestId &&
          r['Selection ID'] !== 'ballots-cast'
      )
      .flatMap((r) => [
        r['Manual Votes'],
        r['Scanned Votes'],
        r['Total Votes'],
      ]);
  }
  function expectRedacted(precinct: string, contestId: string) {
    expect(new Set(getVoteCells(precinct, contestId))).toEqual(
      new Set(['REDACTED'])
    );
  }
  function expectNotRedacted(precinct: string, contestId: string) {
    const cells = getVoteCells(precinct, contestId);
    expect(cells.length).toBeGreaterThan(0);
    expect(cells).not.toContain('REDACTED');
  }

  expectRedacted('Precinct 1', 'best-animal-mammal');
  expectNotRedacted('Precinct 1', 'best-animal-fish');
  expectNotRedacted('Precinct 1', 'fishing');
  expectNotRedacted('Precinct 2', 'best-animal-mammal');
  expectRedacted('Precinct 2', 'best-animal-fish');
  expectRedacted('Precinct 2', 'fishing');
});

test('redacts by contest ballot count in a combined ballot primary', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionCombinedBallotPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  store.setCurrentElectionId(electionId);

  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile: [
      {
        ballotStyleGroupId: 'ballot-style-1',
        batchId: 'batch-1',
        scannerId: 'scanner-1',
        precinctId: 'precinct-1',
        votingMethod: 'precinct',
        votes: {
          'governor-democratic': ['alice-jones'],
          'circuit-court-judge': [],
        },
        card: { type: 'bmd' },
        multiplier: 3,
      },
    ],
    store,
    pollingPlaceId: 'precinct-1-polling-place',
  });

  const { rows } = parseCsv(
    await iterableToString(
      generateTallyReportCsv({
        store,
        filename: mockFileName(),
        redactBelowBallotCount: 10,
      })
    )
  );
  expect(getContestTotals(rows, 'governor-democratic')).toEqual([
    ...range(0, 8).map(() => 'REDACTED'),
    '3',
  ]);
  expect(getContestTotals(rows, 'governor-republican')).toEqual(
    range(0, 6).map(() => '0')
  );
  expect(getContestTotals(rows, 'circuit-court-judge')).toEqual([
    ...range(0, 6).map(() => 'REDACTED'),
    '3',
  ]);
});
