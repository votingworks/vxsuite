import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  electionCombinedBallotPrimaryFixtures,
  electionTwoPartyPrimaryFixtures,
} from '@votingworks/fixtures';
import {
  BooleanEnvironmentVariableName,
  buildManualResultsFixture,
  getFeatureFlagMock,
} from '@votingworks/utils';
import {
  type BallotStyleGroupId,
  DEFAULT_SYSTEM_SETTINGS,
  Tabulation,
} from '@votingworks/types';
import {
  buildTestEnvironment,
  configureMachine,
  mockElectionManagerAuth,
} from '../test/app.ts';
import { addMockCvrFileToStore } from '../test/mock_cvr_file.ts';
import { seedCombinedBallotPrimaryCvrsAndAdjudications } from '../test/combined_ballot_primary_fixture.ts';
import { getCardCounts } from './reports/report_data.ts';

vi.setConfig({
  testTimeout: 60_000,
});

// mock SKIP_CVR_BALLOT_HASH_CHECK to allow us to use old cvr fixtures
const featureFlagMock = getFeatureFlagMock();
vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

beforeEach(() => {
  vi.clearAllMocks();
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_CVR_BALLOT_HASH_CHECK
  );
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_CAST_VOTE_RECORDS_AUTHENTICATION
  );
});

afterEach(() => {
  featureFlagMock.resetFeatureFlags();
});

test('card counts', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionTwoPartyPrimaryFixtures;
  const { election } = electionDefinition;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  await apiClient.setManualResults({
    precinctId: 'precinct-1',
    ballotStyleGroupId: '1M',
    votingMethod: 'precinct',
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 10,
      contestResultsSummaries: {},
    }),
  });

  expect(
    getCardCounts(workspace.store, {
      filter: { ballotStyleGroupIds: ['1M'] as BallotStyleGroupId[] },
      groupBy: {},
    })
  ).toEqual([
    {
      bmd: [56],
      hmpb: [],
      manual: 10,
    },
  ]);

  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: { groupByPrecinct: true },
    })
  ).toEqual([
    {
      precinctId: 'precinct-1',
      bmd: [56],
      hmpb: [],
      manual: 10,
    },
    {
      precinctId: 'precinct-2',
      bmd: [56],
      hmpb: [],
      manual: 0,
    },
  ]);

  expect(
    getCardCounts(workspace.store, {
      filter: { ballotStyleGroupIds: ['1M'] as BallotStyleGroupId[] },
      groupBy: { groupByPrecinct: true },
    })
  ).toEqual([
    {
      precinctId: 'precinct-1',
      bmd: [28],
      hmpb: [],
      manual: 10,
    },
    {
      precinctId: 'precinct-2',
      bmd: [28],
      hmpb: [],
      manual: 0,
    },
  ]);

  // every polling place is included, though all ballots were scanned at one
  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: { groupByPollingPlace: true },
    })
  ).toEqual([
    {
      pollingPlaceId: 'precinct-1-polling-place',
      bmd: [112],
      hmpb: [],
      manual: 0,
    },
    {
      pollingPlaceId: 'precinct-2-polling-place',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      pollingPlaceId: Tabulation.MANUAL_POLLING_PLACE_ID,
      bmd: [],
      hmpb: [],
      manual: 10,
    },
  ]);

  // ...unless a batch attribute is involved
  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: { groupByPollingPlace: true, groupByScanner: true },
    })
  ).toEqual([
    {
      pollingPlaceId: 'precinct-1-polling-place',
      scannerId: expect.any(String),
      bmd: [112],
      hmpb: [],
      manual: 0,
    },
    {
      pollingPlaceId: Tabulation.MANUAL_POLLING_PLACE_ID,
      scannerId: Tabulation.MANUAL_SCANNER_ID,
      bmd: [],
      hmpb: [],
      manual: 10,
    },
  ]);
});

test('combined ballot primary: card counts with party inferred from votes', async () => {
  const electionDefinition =
    electionCombinedBallotPrimaryFixtures.readElectionDefinition();
  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachine(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, electionDefinition.election);

  // 10 CVRs after adjudication:
  //   4 Dem:
  //     2 happy-path HMPB sheet 1 + 1 happy-path BMD (mixed card types in
  //       one group — exercises card-type axis of (group, card) aggregation)
  //     + 1 resolved crossover HMPB sheet 1
  //   2 Rep — HMPB sheet 1
  //   1 Lib — BMD
  //   3 No Party:
  //     1 nonpartisan-only — HMPB sheet 2 (exercises sheet-number axis)
  //     1 unresolved crossover + 1 flipped Dem — HMPB sheet 1
  await seedCombinedBallotPrimaryCvrsAndAdjudications({
    apiClient,
    electionId,
    store: workspace.store,
  });

  // Overall count, no grouping
  expect(getCardCounts(workspace.store, { filter: {}, groupBy: {} })).toEqual([
    { bmd: [2], hmpb: [7, 1], manual: 0 },
  ]);

  // Group by party only — collapses unassigned ballots into a single
  // NO_PARTY_ID row (rendered as "No Party").
  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: { groupByParty: true },
    })
  ).toEqual([
    {
      partyId: 'democratic-party',
      bmd: [1],
      hmpb: [3],
      manual: 0,
    },
    {
      partyId: 'republican-party',
      bmd: [],
      hmpb: [2],
      manual: 0,
    },
    {
      partyId: 'libertarian-party',
      bmd: [1],
      hmpb: [],
      manual: 0,
    },
    {
      partyId: Tabulation.NO_PARTY_ID,
      bmd: [],
      hmpb: [2, 1],
      manual: 0,
    },
  ]);

  // Group by precinct + party — matches the Precinct Ballot Count Report
  // screen's groupBy. All ballots are in precinct-1; precinct-2 gets zero-count
  // rows for each party.
  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: { groupByPrecinct: true, groupByParty: true },
    })
  ).toEqual([
    {
      precinctId: 'precinct-1',
      partyId: 'democratic-party',
      bmd: [1],
      hmpb: [3],
      manual: 0,
    },
    {
      precinctId: 'precinct-1',
      partyId: 'republican-party',
      bmd: [],
      hmpb: [2],
      manual: 0,
    },
    {
      precinctId: 'precinct-1',
      partyId: 'libertarian-party',
      bmd: [1],
      hmpb: [],
      manual: 0,
    },
    {
      precinctId: 'precinct-1',
      partyId: Tabulation.NO_PARTY_ID,
      bmd: [],
      hmpb: [2, 1],
      manual: 0,
    },
    {
      precinctId: 'precinct-2',
      partyId: 'democratic-party',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      precinctId: 'precinct-2',
      partyId: 'republican-party',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      precinctId: 'precinct-2',
      partyId: 'libertarian-party',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      precinctId: 'precinct-2',
      partyId: Tabulation.NO_PARTY_ID,
      bmd: [],
      hmpb: [],
      manual: 0,
    },
  ]);

  // Group by voting method + party — matches the canned Voting Method
  // Ballot Count Report screen's groupBy. All ballots are 'precinct';
  // 'absentee' rows are zero.
  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: { groupByVotingMethod: true, groupByParty: true },
    })
  ).toEqual([
    {
      votingMethod: 'precinct',
      partyId: 'democratic-party',
      bmd: [1],
      hmpb: [3],
      manual: 0,
    },
    {
      votingMethod: 'precinct',
      partyId: 'republican-party',
      bmd: [],
      hmpb: [2],
      manual: 0,
    },
    {
      votingMethod: 'precinct',
      partyId: 'libertarian-party',
      bmd: [1],
      hmpb: [],
      manual: 0,
    },
    {
      votingMethod: 'precinct',
      partyId: Tabulation.NO_PARTY_ID,
      bmd: [],
      hmpb: [2, 1],
      manual: 0,
    },
    {
      votingMethod: 'absentee',
      partyId: 'democratic-party',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      votingMethod: 'absentee',
      partyId: 'republican-party',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      votingMethod: 'absentee',
      partyId: 'libertarian-party',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      votingMethod: 'absentee',
      partyId: Tabulation.NO_PARTY_ID,
      bmd: [],
      hmpb: [],
      manual: 0,
    },
  ]);

  // Non-party groupings still aggregate every ballot regardless of party.
  // ballot-style-2 exists in the election but has no CVRs in this fixture.
  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: { groupByBallotStyle: true },
    })
  ).toEqual([
    {
      ballotStyleGroupId: 'ballot-style-1',
      bmd: [2],
      hmpb: [7, 1],
      manual: 0,
    },
    {
      ballotStyleGroupId: 'ballot-style-2',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
  ]);

  // Ballot style + party — exercises the groupByBallotStyle branch of the
  // combined ballot primary reroute (the Custom Ballot Count Report builder allows this
  // combination). All CVRs are on ballot-style-1; ballot-style-2 gets
  // zero-count rows for each party.
  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: { groupByBallotStyle: true, groupByParty: true },
    })
  ).toEqual([
    {
      ballotStyleGroupId: 'ballot-style-1',
      partyId: 'democratic-party',
      bmd: [1],
      hmpb: [3],
      manual: 0,
    },
    {
      ballotStyleGroupId: 'ballot-style-1',
      partyId: 'republican-party',
      bmd: [],
      hmpb: [2],
      manual: 0,
    },
    {
      ballotStyleGroupId: 'ballot-style-1',
      partyId: 'libertarian-party',
      bmd: [1],
      hmpb: [],
      manual: 0,
    },
    {
      ballotStyleGroupId: 'ballot-style-1',
      partyId: Tabulation.NO_PARTY_ID,
      bmd: [],
      hmpb: [2, 1],
      manual: 0,
    },
    {
      ballotStyleGroupId: 'ballot-style-2',
      partyId: 'democratic-party',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      ballotStyleGroupId: 'ballot-style-2',
      partyId: 'republican-party',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      ballotStyleGroupId: 'ballot-style-2',
      partyId: 'libertarian-party',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      ballotStyleGroupId: 'ballot-style-2',
      partyId: Tabulation.NO_PARTY_ID,
      bmd: [],
      hmpb: [],
      manual: 0,
    },
  ]);

  // Exercise the batch / batch date / scanner / polling place branches of the
  // combined ballot primary reroute. All ballots are in batch-1 / scanner-1 /
  // polling-place-1, so each party row collapses to a single bucket.
  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: {
        groupByParty: true,
        groupByBatch: true,
        groupByBatchDate: true,
        groupByScanner: true,
        groupByPollingPlace: true,
      },
    })
  ).toEqual([
    {
      partyId: 'democratic-party',
      batchId: 'batch-1',
      batchDate: expect.any(String),
      scannerId: 'scanner-1',
      pollingPlaceId: 'polling-place-1',
      bmd: [1],
      hmpb: [3],
      manual: 0,
    },
    {
      partyId: 'republican-party',
      batchId: 'batch-1',
      batchDate: expect.any(String),
      scannerId: 'scanner-1',
      pollingPlaceId: 'polling-place-1',
      bmd: [],
      hmpb: [2],
      manual: 0,
    },
    {
      partyId: 'libertarian-party',
      batchId: 'batch-1',
      batchDate: expect.any(String),
      scannerId: 'scanner-1',
      pollingPlaceId: 'polling-place-1',
      bmd: [1],
      hmpb: [],
      manual: 0,
    },
    {
      partyId: Tabulation.NO_PARTY_ID,
      batchId: 'batch-1',
      batchDate: expect.any(String),
      scannerId: 'scanner-1',
      pollingPlaceId: 'polling-place-1',
      bmd: [],
      hmpb: [2, 1],
      manual: 0,
    },
  ]);
});

test('combined ballot primary: card counts with partyIds filter', async () => {
  const electionDefinition =
    electionCombinedBallotPrimaryFixtures.readElectionDefinition();
  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachine(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, electionDefinition.election);

  await seedCombinedBallotPrimaryCvrsAndAdjudications({
    apiClient,
    electionId,
    store: workspace.store,
  });

  // Filter to a single party — only ballots whose inferred party matches.
  // Dem inferred ballots: 3 HMPB sheet 1 (2 happy-path + 1 resolved crossover)
  // + 1 BMD. Crossover ballots and the flipped-to-no-party ballot
  // are excluded.
  expect(
    getCardCounts(workspace.store, {
      filter: { partyIds: ['democratic-party'] },
      groupBy: {},
    })
  ).toEqual([{ bmd: [1], hmpb: [3], manual: 0 }]);

  expect(
    getCardCounts(workspace.store, {
      filter: { partyIds: ['republican-party'] },
      groupBy: {},
    })
  ).toEqual([{ bmd: [], hmpb: [2], manual: 0 }]);

  // Multi-party filter — union of matching ballots.
  expect(
    getCardCounts(workspace.store, {
      filter: { partyIds: ['democratic-party', 'libertarian-party'] },
      groupBy: {},
    })
  ).toEqual([{ bmd: [2], hmpb: [3], manual: 0 }]);

  // Combined with groupByPrecinct — only precinct-1 has matching ballots;
  // precinct-2 has zero.
  expect(
    getCardCounts(workspace.store, {
      filter: { partyIds: ['democratic-party'] },
      groupBy: { groupByPrecinct: true },
    })
  ).toEqual([
    {
      precinctId: 'precinct-1',
      bmd: [1],
      hmpb: [3],
      manual: 0,
    },
    {
      precinctId: 'precinct-2',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
  ]);

  // Combined with groupByParty — the group expansion should only include the
  // filtered party, not the full set.
  expect(
    getCardCounts(workspace.store, {
      filter: { partyIds: ['democratic-party'] },
      groupBy: { groupByParty: true },
    })
  ).toEqual([
    {
      partyId: 'democratic-party',
      bmd: [1],
      hmpb: [3],
      manual: 0,
    },
  ]);

  // "No Party" filter — matches ballots with no inferred party. After
  // adjudication, these are: 1 unresolved crossover (HMPB sheet 1) +
  // 1 flipped-Dem (HMPB sheet 1) + 1 nonpartisan-only (HMPB sheet 2).
  expect(
    getCardCounts(workspace.store, {
      filter: { partyIds: [Tabulation.NO_PARTY_ID] },
      groupBy: {},
    })
  ).toEqual([{ bmd: [], hmpb: [2, 1], manual: 0 }]);

  // Real party + "No Party" — union of Dem (4) + No Party (3)
  expect(
    getCardCounts(workspace.store, {
      filter: { partyIds: ['democratic-party', Tabulation.NO_PARTY_ID] },
      groupBy: {},
    })
  ).toEqual([{ bmd: [1], hmpb: [5, 1], manual: 0 }]);

  // "No Party" filter combined with groupByParty — only the "No Party" group
  // appears.
  expect(
    getCardCounts(workspace.store, {
      filter: { partyIds: [Tabulation.NO_PARTY_ID] },
      groupBy: { groupByParty: true },
    })
  ).toEqual([
    {
      partyId: Tabulation.NO_PARTY_ID,
      bmd: [],
      hmpb: [2, 1],
      manual: 0,
    },
  ]);

  // Real party + "No Party" with groupByParty — both groups appear, real
  // parties not in the filter are omitted.
  expect(
    getCardCounts(workspace.store, {
      filter: { partyIds: ['democratic-party', Tabulation.NO_PARTY_ID] },
      groupBy: { groupByParty: true },
    })
  ).toEqual([
    {
      partyId: 'democratic-party',
      bmd: [1],
      hmpb: [3],
      manual: 0,
    },
    {
      partyId: Tabulation.NO_PARTY_ID,
      bmd: [],
      hmpb: [2, 1],
      manual: 0,
    },
  ]);
});

test('withheld unadjudicated central scan ballots still appear in ballot counts', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();

  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachine(
    apiClient,
    auth,
    electionDefinition,
    {
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        countCentralScanBallotsOnlyAfterAdjudication: true,
      },
    }
  );
  mockElectionManagerAuth(auth, electionDefinition.election);

  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile: [
      {
        ballotStyleGroupId: '2F',
        batchId: 'batch-central-write-in',
        scannerId: 'scanner-central',
        scannerMachineType: 'central',
        precinctId: 'precinct-1',
        votingMethod: 'precinct',
        votes: { 'aquarium-council-fish': ['manta-ray', 'write-in-0'] },
        card: { type: 'bmd' },
        multiplier: 3,
      },
      {
        ballotStyleGroupId: '2F',
        batchId: 'batch-central-clean',
        scannerId: 'scanner-central',
        scannerMachineType: 'central',
        precinctId: 'precinct-1',
        votingMethod: 'precinct',
        votes: { 'aquarium-council-fish': ['manta-ray', 'pufferfish'] },
        card: { type: 'bmd' },
        multiplier: 2,
      },
    ],
    store: workspace.store,
    pollingPlaceId: 'polling-place-1',
  });

  // ballot count reports include the withheld ballots
  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: { groupByBatch: true },
    })
  ).toEqual([
    {
      batchId: 'batch-central-clean',
      bmd: [2],
      hmpb: [],
      manual: 0,
    },
    {
      batchId: 'batch-central-write-in',
      bmd: [3],
      hmpb: [],
      manual: 0,
    },
  ]);
  expect(await apiClient.getTotalBallotCount()).toEqual(5);

  // manual tallies always count toward results
  await apiClient.setManualResults({
    precinctId: 'precinct-1',
    ballotStyleGroupId: '2F',
    votingMethod: 'precinct',
    manualResults: buildManualResultsFixture({
      election: electionDefinition.election,
      ballotCount: 10,
      contestResultsSummaries: {},
    }),
  });

  // the reporting status filter separates counted from withheld ballots,
  // and only counted ballots include manual tallies
  expect(
    getCardCounts(workspace.store, {
      filter: { reportingStatus: 'counted' },
      groupBy: {},
    })
  ).toEqual([{ bmd: [2], hmpb: [], manual: 10 }]);
  expect(
    getCardCounts(workspace.store, {
      filter: { reportingStatus: 'notCounted' },
      groupBy: {},
    })
  ).toEqual([{ bmd: [3], hmpb: [] }]);

  // grouping by reporting status shows both rows, which sum to the ballots
  // read, with manual tallies under counted
  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: { groupByReportingStatus: true },
    })
  ).toEqual([
    { reportingStatus: 'counted', bmd: [2], hmpb: [], manual: 10 },
    { reportingStatus: 'notCounted', bmd: [3], hmpb: [], manual: 0 },
  ]);
});

test('reporting status filter when withholding is disabled', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();

  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachine(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, electionDefinition.election);

  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile: [
      {
        ballotStyleGroupId: '2F',
        batchId: 'batch-central-write-in',
        scannerId: 'scanner-central',
        scannerMachineType: 'central',
        precinctId: 'precinct-1',
        votingMethod: 'precinct',
        votes: { 'aquarium-council-fish': ['manta-ray', 'write-in-0'] },
        card: { type: 'bmd' },
        multiplier: 3,
      },
    ],
    store: workspace.store,
    pollingPlaceId: 'polling-place-1',
  });

  // every ballot is counted, none are withheld
  expect(
    getCardCounts(workspace.store, {
      filter: { reportingStatus: 'counted' },
      groupBy: {},
    })
  ).toEqual([{ bmd: [3], hmpb: [], manual: 0 }]);
  expect(
    getCardCounts(workspace.store, {
      filter: { reportingStatus: 'notCounted' },
      groupBy: {},
    })
  ).toEqual([{ bmd: [], hmpb: [] }]);

  // both rows still appear, with nothing withheld
  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: { groupByReportingStatus: true },
    })
  ).toEqual([
    { reportingStatus: 'counted', bmd: [3], hmpb: [], manual: 0 },
    { reportingStatus: 'notCounted', bmd: [], hmpb: [], manual: 0 },
  ]);
});

test('combined ballot primary: card counts grouped by party and reporting status', async () => {
  const electionDefinition =
    electionCombinedBallotPrimaryFixtures.readElectionDefinition();
  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachine(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, electionDefinition.election);
  await seedCombinedBallotPrimaryCvrsAndAdjudications({
    apiClient,
    electionId,
    store: workspace.store,
  });

  // With withholding disabled every ballot is counted, and each party still
  // gets a not counted row
  expect(
    getCardCounts(workspace.store, {
      filter: {},
      groupBy: { groupByParty: true, groupByReportingStatus: true },
    })
  ).toEqual([
    {
      partyId: 'democratic-party',
      reportingStatus: 'counted',
      bmd: [1],
      hmpb: [3],
      manual: 0,
    },
    {
      partyId: 'democratic-party',
      reportingStatus: 'notCounted',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      partyId: 'republican-party',
      reportingStatus: 'counted',
      bmd: [],
      hmpb: [2],
      manual: 0,
    },
    {
      partyId: 'republican-party',
      reportingStatus: 'notCounted',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      partyId: 'libertarian-party',
      reportingStatus: 'counted',
      bmd: [1],
      hmpb: [],
      manual: 0,
    },
    {
      partyId: 'libertarian-party',
      reportingStatus: 'notCounted',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
    {
      partyId: Tabulation.NO_PARTY_ID,
      reportingStatus: 'counted',
      bmd: [],
      hmpb: [2, 1],
      manual: 0,
    },
    {
      partyId: Tabulation.NO_PARTY_ID,
      reportingStatus: 'notCounted',
      bmd: [],
      hmpb: [],
      manual: 0,
    },
  ]);

  // Filtering to one status while grouping by status keeps only its rows
  expect(
    getCardCounts(workspace.store, {
      filter: { reportingStatus: 'counted' },
      groupBy: { groupByParty: true, groupByReportingStatus: true },
    })
  ).toEqual([
    {
      partyId: 'democratic-party',
      reportingStatus: 'counted',
      bmd: [1],
      hmpb: [3],
      manual: 0,
    },
    {
      partyId: 'republican-party',
      reportingStatus: 'counted',
      bmd: [],
      hmpb: [2],
      manual: 0,
    },
    {
      partyId: 'libertarian-party',
      reportingStatus: 'counted',
      bmd: [1],
      hmpb: [],
      manual: 0,
    },
    {
      partyId: Tabulation.NO_PARTY_ID,
      reportingStatus: 'counted',
      bmd: [],
      hmpb: [2, 1],
      manual: 0,
    },
  ]);
});
