import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  electionGridLayoutNewHampshireTestBallotFixtures,
  electionCombinedBallotPrimaryFixtures,
  electionPrimaryPrecinctSplitsFixtures,
  electionTwoPartyPrimaryFixtures,
} from '@votingworks/fixtures';
import {
  BooleanEnvironmentVariableName,
  buildManualResultsFixture,
  getFeatureFlagMock,
} from '@votingworks/utils';
import { assert, assertDefined, find, ok } from '@votingworks/basics';
import {
  type BallotStyleGroupId,
  DEFAULT_SYSTEM_SETTINGS,
  DEV_MACHINE_ID,
  Tabulation,
} from '@votingworks/types';
import {
  buildTestEnvironment,
  configureMachine,
  mockElectionManagerAuth,
} from '../test/app.ts';
import {
  type MockCastVoteRecordFile,
  addMockCvrFileToStore,
} from '../test/mock_cvr_file.ts';
import {
  seedCombinedBallotPrimaryCvrsAndAdjudications,
  seedCombinedBallotPrimaryWriteIns,
} from '../test/combined_ballot_primary_fixture.ts';
import type { AdjudicatedContestOption } from './types.ts';
import {
  getElectionWriteInSummary,
  getTallyReportResults,
} from './reports/report_data.ts';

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

function configureMachineWithEarlyVoting(
  ...[apiClient, auth, electionDefinition]: Parameters<typeof configureMachine>
): Promise<string> {
  return configureMachine(apiClient, auth, electionDefinition, {
    systemSettings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      enableEarlyVoting: true,
    },
  });
}

test('general, full election, write in adjudication', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const { castVoteRecordExport } =
    electionGridLayoutNewHampshireTestBallotFixtures;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  await configureMachineWithEarlyVoting(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  const writeInContestId =
    'State-Representatives-Hillsborough-District-34-b1012d38';
  const officialCandidateId = 'Obadiah-Carrigan-5c95145a';

  // check results before any write-in adjudication
  const fullElectionTallyReportList = await getTallyReportResults(
    workspace.store,
    { filter: {}, groupBy: {} }
  );
  expect(fullElectionTallyReportList).toHaveLength(1);
  const [fullElectionTallyReport] = fullElectionTallyReportList;
  assert(fullElectionTallyReport);
  assert(!fullElectionTallyReport.hasPartySplits);

  expect(fullElectionTallyReport.contestIds).toEqual(
    electionDefinition.election.contests.map((c) => c.id)
  );
  expect(fullElectionTallyReport.manualResults).toBeUndefined();
  expect(fullElectionTallyReport.cardCounts).toEqual({
    bmd: [],
    hmpb: [184],
  });
  expect(
    fullElectionTallyReport.scannedResults.contestResults[writeInContestId]
  ).toMatchObject({
    ballots: 184,
    undervotes: 12,
    tallies: {
      'Obadiah-Carrigan-5c95145a': {
        id: 'Obadiah-Carrigan-5c95145a',
        name: 'Obadiah Carrigan',
        tally: 60,
      },
      [Tabulation.PENDING_WRITE_IN_ID]: {
        ...Tabulation.PENDING_WRITE_IN_CANDIDATE,
        tally: 56,
      },
    },
  });

  // adjudicate some write-ins
  const unofficialCandidate = await apiClient.addWriteInCandidate({
    contestId: writeInContestId,
    name: 'Unofficial Candidate',
  });
  const writeIns: Array<{
    cvrId: string;
    contestId: string;
    optionId: string;
  }> = [];
  const queue = await apiClient.getBallotAdjudicationQueue();
  for (const cvrId of queue) {
    const adjData = assertDefined(
      (await apiClient.claimAndLoadBallot({ cvrId })).unsafeUnwrap()
    ).data;
    const contest = adjData.contests.find(
      (c) => c.contestId === writeInContestId
    );
    if (!contest) continue;
    for (const option of contest.options) {
      if (option.writeInRecord) {
        writeIns.push({
          cvrId,
          contestId: writeInContestId,
          optionId: option.writeInRecord.optionId,
        });
      }
    }
  }
  expect(writeIns).toHaveLength(56);
  const NUM_INVALID = 24;
  const NUM_OFFICIAL = 16;
  const NUM_UNOFFICIAL = 56 - NUM_INVALID - NUM_OFFICIAL;
  for (const [i, writeIn] of writeIns.entries()) {
    const { cvrId, contestId, optionId } = writeIn;
    (await apiClient.claimAndLoadBallot({ cvrId })).unsafeUnwrap();
    let optionAdjudication: AdjudicatedContestOption;
    if (i < NUM_INVALID) {
      optionAdjudication = {
        type: 'write-in-option',
        hasVote: false,
      };
    } else if (i < NUM_INVALID + NUM_OFFICIAL) {
      optionAdjudication = {
        type: 'write-in-option',
        candidateId: officialCandidateId,
        candidateType: 'official-candidate',
        hasVote: true,
      };
    } else {
      optionAdjudication = {
        type: 'write-in-option',
        candidateName: unofficialCandidate.name,
        candidateType: 'write-in-candidate',
        hasVote: true,
      };
    }
    expect(
      await apiClient.adjudicateCvr({
        cvrId,
        contests: [
          {
            contestId,
            adjudicatedContestOptionById: {
              [optionId]: optionAdjudication,
            },
          },
        ],
      })
    ).toEqual(ok());
  }

  const wiaFullElectionTallyReportList = await getTallyReportResults(
    workspace.store,
    { filter: {}, groupBy: {} }
  );
  expect(wiaFullElectionTallyReportList).toHaveLength(1);
  const [wiaFullElectionTallyReport] = wiaFullElectionTallyReportList;
  assert(wiaFullElectionTallyReport);
  assert(!wiaFullElectionTallyReport.hasPartySplits);

  expect(wiaFullElectionTallyReport.manualResults).toBeUndefined();
  expect(wiaFullElectionTallyReport.cardCounts).toMatchObject({
    bmd: [],
    hmpb: [184],
  });
  expect(
    wiaFullElectionTallyReport.scannedResults.contestResults[writeInContestId]
  ).toMatchObject({
    ballots: 184,
    undervotes: 12 + NUM_INVALID,
    tallies: {
      'Obadiah-Carrigan-5c95145a': {
        id: 'Obadiah-Carrigan-5c95145a',
        name: 'Obadiah Carrigan',
        tally: 60 + NUM_OFFICIAL,
      },
      [unofficialCandidate.id]: {
        id: unofficialCandidate.id,
        isWriteIn: true,
        name: unofficialCandidate.name,
        tally: NUM_UNOFFICIAL,
      },
    },
  });
});

test('general, reports by voting method, manual data', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const { castVoteRecordExport } =
    electionGridLayoutNewHampshireTestBallotFixtures;
  const { election } = electionDefinition;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  await configureMachineWithEarlyVoting(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  const writeInContestId =
    'State-Representatives-Hillsborough-District-34-b1012d38';

  // add unofficial candidate for manual results to reference
  const unofficialCandidate = await apiClient.addWriteInCandidate({
    contestId: writeInContestId,
    name: 'Unofficial Candidate',
  });

  // add manual results
  const absenteeManualResults = buildManualResultsFixture({
    election,
    ballotCount: 10,
    contestResultsSummaries: {
      [writeInContestId]: {
        type: 'candidate',
        ballots: 10,
        writeInOptionTallies: {
          [unofficialCandidate.id]: {
            tally: 10,
            name: unofficialCandidate.name,
          },
        },
      },
    },
  });
  await apiClient.setManualResults({
    precinctId: election.precincts[0]!.id,
    ballotStyleGroupId: election.ballotStyles[0]!.groupId,
    votingMethod: 'absentee',
    manualResults: absenteeManualResults,
  });

  // Case 1: incorporating manual results alongside scanned results
  const votingMethodTallyReportList = await getTallyReportResults(
    workspace.store,
    {
      filter: {},
      groupBy: { groupByVotingMethod: true },
    }
  );
  expect(votingMethodTallyReportList).toHaveLength(3);
  const absenteeTallyReport = find(
    votingMethodTallyReportList,
    (report) => report.votingMethod === 'absentee'
  );
  const precinctTallyReport = find(
    votingMethodTallyReportList,
    (report) => report.votingMethod === 'precinct'
  );
  assert(!absenteeTallyReport.hasPartySplits);
  assert(!precinctTallyReport.hasPartySplits);

  // all contests should be included as voting method doesn't exclude any contests
  expect(absenteeTallyReport.contestIds).toEqual(
    electionDefinition.election.contests.map((c) => c.id)
  );

  // scanned results should be the same
  expect(absenteeTallyReport.scannedResults).toEqual(
    precinctTallyReport.scannedResults
  );

  // card counts should be different on account of manual results
  expect(absenteeTallyReport.cardCounts).toEqual({
    bmd: [],
    hmpb: [92],
    manual: 10,
  });
  expect(precinctTallyReport.cardCounts).toEqual({
    bmd: [],
    hmpb: [92],
  });

  expect(precinctTallyReport.manualResults).toBeUndefined();
  const receivedAbsenteeManualResults = absenteeTallyReport.manualResults;
  expect(receivedAbsenteeManualResults).toBeDefined();
  expect(receivedAbsenteeManualResults).toMatchObject(absenteeManualResults);

  // Case 2: ignoring manual results due to filter
  const scannerFilteredTallyReportResult = await getTallyReportResults(
    workspace.store,
    {
      filter: { scannerIds: [DEV_MACHINE_ID] },
      groupBy: { groupByVotingMethod: true },
    }
  );
  expect(scannerFilteredTallyReportResult).toHaveLength(3);
  const scannerAbsenteeTallyReport = find(
    scannerFilteredTallyReportResult,
    (report) => report.votingMethod === 'absentee'
  );

  expect(scannerAbsenteeTallyReport.scannedResults).toEqual(
    absenteeTallyReport.scannedResults
  );
  expect(scannerAbsenteeTallyReport.manualResults).toBeUndefined();

  // Case 3: incorporating manual results as separate reports due to grouping
  const batchGroupedTallyReportResult = await getTallyReportResults(
    workspace.store,
    {
      filter: {},
      groupBy: { groupByBatch: true, groupByVotingMethod: true },
    }
  );
  expect(batchGroupedTallyReportResult).toMatchObject(
    expect.arrayContaining([
      expect.objectContaining({
        batchId: expect.anything(),
        votingMethod: 'precinct',
      }),
      expect.objectContaining({
        batchId: expect.anything(),
        votingMethod: 'absentee',
      }),
      expect.objectContaining({
        batchId: Tabulation.MANUAL_BATCH_ID,
        votingMethod: 'absentee',
        manualResults: expect.anything(),
      }),
    ])
  );
});

test('primary, full election', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionTwoPartyPrimaryFixtures;
  const { election } = electionDefinition;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  await configureMachineWithEarlyVoting(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  const fullElectionTallyReportList = await getTallyReportResults(
    workspace.store,
    { filter: {}, groupBy: {} }
  );
  expect(fullElectionTallyReportList).toHaveLength(1);
  const [fullElectionTallyReport] = fullElectionTallyReportList;
  assert(fullElectionTallyReport);
  assert(fullElectionTallyReport.hasPartySplits);

  // should contain all contests, as filtering contests by party is the frontend's responsibility
  expect(fullElectionTallyReport.contestIds).toEqual(
    election.contests.map((c) => c.id)
  );

  // should have card counts by party as needed for the report display
  expect(fullElectionTallyReport.cardCountsByParty).toEqual({
    '0': {
      bmd: [56],
      hmpb: [],
    },
    '1': {
      bmd: [56],
      hmpb: [],
    },
  });

  expect(fullElectionTallyReport.scannedResults.cardCounts).toEqual({
    bmd: [112],
    hmpb: [],
    manual: 0,
  });

  // check one contest for sanity
  expect(
    fullElectionTallyReport.scannedResults.contestResults['fishing']
  ).toEqual({
    ballots: 112,
    contestId: 'fishing',
    contestType: 'yesno',
    tallies: {
      'ban-fishing': 8,
      'allow-fishing': 8,
      'regulate-fishing': 8,
    },
    overvotes: 8,
    undervotes: 80,
  });

  // no manual results
  expect(fullElectionTallyReport.manualResults).toBeUndefined();
});

test('primary, full election, with manual results', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionTwoPartyPrimaryFixtures;
  const { election } = electionDefinition;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  await configureMachineWithEarlyVoting(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  // add some manual results for a single ballot style, representing only one party
  await apiClient.setManualResults({
    precinctId: 'precinct-1',
    ballotStyleGroupId: '1M',
    votingMethod: 'absentee',
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 10,
      contestResultsSummaries: {},
    }),
  });

  const fullElectionTallyReportList = await getTallyReportResults(
    workspace.store,
    { filter: {}, groupBy: {} }
  );
  expect(fullElectionTallyReportList).toHaveLength(1);
  const [fullElectionTallyReport] = fullElectionTallyReportList;
  assert(fullElectionTallyReport);
  assert(fullElectionTallyReport.hasPartySplits);

  // manual results should affect only the parties their ballot styles represent
  expect(fullElectionTallyReport.cardCountsByParty).toEqual({
    '0': {
      bmd: [56],
      hmpb: [],
      manual: 10,
    },
    '1': {
      bmd: [56],
      hmpb: [],
    },
  });

  expect(fullElectionTallyReport.scannedResults.cardCounts).toEqual({
    bmd: [112],
    hmpb: [],
    manual: 0,
  });

  expect(fullElectionTallyReport.manualResults?.ballotCount).toEqual(10);
});

test('single language primary, reports by ballot style', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionTwoPartyPrimaryFixtures;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  await configureMachineWithEarlyVoting(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  const ballotStyleTallyReportList = await getTallyReportResults(
    workspace.store,
    {
      filter: {},
      groupBy: { groupByBallotStyle: true },
    }
  );
  expect(ballotStyleTallyReportList).toHaveLength(2);
  const mammalBallotStyleTallyReport = find(
    ballotStyleTallyReportList,
    (report) => report.ballotStyleGroupId === '1M'
  );
  const fishBallotStyleTallyReport = find(
    ballotStyleTallyReportList,
    (report) => report.ballotStyleGroupId === '2F'
  );
  assert(mammalBallotStyleTallyReport.hasPartySplits);
  assert(fishBallotStyleTallyReport.hasPartySplits);

  // card counts should reflect the fact that each report only represents one party
  expect(mammalBallotStyleTallyReport.cardCountsByParty).toEqual({
    '0': {
      bmd: [56],
      hmpb: [],
    },
  });
  expect(fishBallotStyleTallyReport.cardCountsByParty).toEqual({
    '1': {
      bmd: [56],
      hmpb: [],
    },
  });

  // contest lists should be different
  expect(mammalBallotStyleTallyReport.contestIds).toEqual([
    'best-animal-mammal',
    'zoo-council-mammal',
    'new-zoo-either',
    'new-zoo-pick',
    'fishing',
  ]);
  expect(fishBallotStyleTallyReport.contestIds).toEqual([
    'best-animal-fish',
    'aquarium-council-fish',
    'new-zoo-either',
    'new-zoo-pick',
    'fishing',
  ]);
});

test('multi language, filtered by ballot style - grouped by precinct', async () => {
  const electionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionPrimaryPrecinctSplitsFixtures;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  await configureMachineWithEarlyVoting(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  const precinctTallyReportList = await getTallyReportResults(workspace.store, {
    filter: {
      ballotStyleGroupIds: ['1-Ma', '4-F'] as BallotStyleGroupId[],
    },
    groupBy: { groupByPrecinct: true },
  });
  expect(precinctTallyReportList).toHaveLength(3);

  const congressional1split1 = precinctTallyReportList.find(
    (r) => r.precinctId === 'precinct-c1-w1-1'
  );
  assert(congressional1split1);
  assert(congressional1split1.hasPartySplits);

  const congressional1split2 = precinctTallyReportList.find(
    (r) => r.precinctId === 'precinct-c1-w1-1'
  );
  assert(congressional1split2);
  assert(congressional1split2.hasPartySplits);

  const congressional2 = precinctTallyReportList.find(
    (r) => r.precinctId === 'precinct-c2'
  );
  assert(congressional2);
  assert(congressional2.hasPartySplits);

  expect(congressional1split1.cardCountsByParty).toEqual({
    '0': {
      bmd: [],
      hmpb: [72],
    },
  });
  expect(congressional1split2.cardCountsByParty).toEqual({
    '0': {
      bmd: [],
      hmpb: [72],
    },
  });
  expect(congressional2.cardCountsByParty).toEqual({
    '1': {
      bmd: [],
      hmpb: [72],
    },
  });
});

test('multi language, filtered by party - grouped by ballot style', async () => {
  const electionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionPrimaryPrecinctSplitsFixtures;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  await configureMachineWithEarlyVoting(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  const precinctTallyReportList = await getTallyReportResults(workspace.store, {
    filter: { partyIds: ['0'] },
    groupBy: { groupByBallotStyle: true },
  });
  expect(precinctTallyReportList).toHaveLength(4);

  expect(
    precinctTallyReportList.map((report) => report.ballotStyleGroupId)
  ).toEqual(['1-Ma', '2-Ma', '3-Ma', '4-Ma']);
  for (const report of precinctTallyReportList) {
    assert(report.hasPartySplits);
    expect(report.cardCountsByParty).toEqual({
      '0': {
        bmd: [],
        hmpb: [report.ballotStyleGroupId === '1-Ma' ? 144 : 72],
      },
    });
  }
});

test('multi language, reports by ballot style - agnostic to language specific ballot style', async () => {
  const electionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionPrimaryPrecinctSplitsFixtures;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  await configureMachineWithEarlyVoting(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  const ballotStyleTallyReportList = await getTallyReportResults(
    workspace.store,
    {
      filter: {},
      groupBy: { groupByBallotStyle: true },
    }
  );
  expect(electionDefinition.election.ballotStyles).toHaveLength(8 * 4);
  expect(ballotStyleTallyReportList).toHaveLength(8);

  // We don't need to inspect the results for all 8 ballot styles, chose one for each party.
  const firstMammalTallyReport = find(
    ballotStyleTallyReportList,
    (report) => report.ballotStyleGroupId === '1-Ma'
  );
  const fourthFishTallyReport = find(
    ballotStyleTallyReportList,
    (report) => report.ballotStyleGroupId === '4-F'
  );
  assert(firstMammalTallyReport.hasPartySplits);
  assert(fourthFishTallyReport.hasPartySplits);
  expect(firstMammalTallyReport.cardCountsByParty).toEqual({
    '0': {
      bmd: [],
      hmpb: [144],
    },
  });
  expect(fourthFishTallyReport.cardCountsByParty).toEqual({
    '1': {
      bmd: [],
      hmpb: [72],
    },
  });
  // contest lists should be different
  expect(firstMammalTallyReport.contestIds).toEqual([
    'county-leader-mammal',
    'congressional-1-mammal',
    'water-1-fishing',
  ]);
  expect(fourthFishTallyReport.contestIds).toEqual([
    'county-leader-fish',
    'congressional-2-fish',
    'water-2-fishing',
  ]);
});

test('general, reports grouped by voting method with early voting data', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const { election } = electionDefinition;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachineWithEarlyVoting(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, election);

  // add mock CVRs with different ballot casting modes
  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    {
      ballotStyleGroupId: election.ballotStyles[0]!.groupId,
      batchId: 'election-day-batch',
      scannerId: 'scanner-1',
      precinctId: election.precincts[0]!.id,
      votingMethod: 'precinct',
      votes: {},
      card: { type: 'hmpb', sheetNumber: 1 },
      multiplier: 10,
    },
    {
      ballotStyleGroupId: election.ballotStyles[0]!.groupId,
      batchId: 'election-day-batch',
      scannerId: 'scanner-1',
      precinctId: election.precincts[0]!.id,
      votingMethod: 'absentee',
      votes: {},
      card: { type: 'hmpb', sheetNumber: 1 },
      multiplier: 8,
    },
    {
      ballotStyleGroupId: election.ballotStyles[0]!.groupId,
      batchId: 'early-voting-batch',
      scannerId: 'scanner-1',
      precinctId: election.precincts[0]!.id,
      votingMethod: 'precinct',
      votes: {},
      card: { type: 'hmpb', sheetNumber: 1 },
      ballotCastingMode: 'early_voting',
      multiplier: 7,
    },
    {
      ballotStyleGroupId: election.ballotStyles[0]!.groupId,
      batchId: 'early-voting-batch',
      scannerId: 'scanner-1',
      precinctId: election.precincts[0]!.id,
      votingMethod: 'absentee',
      votes: {},
      card: { type: 'hmpb', sheetNumber: 1 },
      ballotCastingMode: 'early_voting',
      multiplier: 5,
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile,
    store: workspace.store,
    pollingPlaceId: 'polling-place-1',
  });

  const tallyReportList = await getTallyReportResults(workspace.store, {
    filter: {},
    groupBy: { groupByVotingMethod: true },
  });
  expect(tallyReportList).toHaveLength(3);

  const precinctReport = find(
    tallyReportList,
    (report) => report.votingMethod === 'precinct'
  );
  const absenteeReport = find(
    tallyReportList,
    (report) => report.votingMethod === 'absentee'
  );
  const earlyVotingReport = find(
    tallyReportList,
    (report) => report.votingMethod === 'early_voting'
  );

  assert(!precinctReport.hasPartySplits);
  assert(!absenteeReport.hasPartySplits);
  assert(!earlyVotingReport.hasPartySplits);

  // precinct ballots from election day only
  expect(precinctReport.cardCounts).toEqual({
    bmd: [],
    hmpb: [10],
  });

  // absentee ballots from election day only
  expect(absenteeReport.cardCounts).toEqual({
    bmd: [],
    hmpb: [8],
  });

  // early voting includes both precinct and absentee ballots from the early voting batch
  expect(earlyVotingReport.cardCounts).toEqual({
    bmd: [],
    hmpb: [12],
  });
});

test('primary, reports grouped by voting method, filtered by precinct', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionTwoPartyPrimaryFixtures;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachineWithEarlyVoting(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, electionDefinition.election);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  // add early voting CVRs for precinct-1, both parties
  const mockEarlyVotingCvrs: MockCastVoteRecordFile = [
    {
      ballotStyleGroupId: '1M',
      batchId: 'early-voting-batch',
      scannerId: 'scanner-ev',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: { fishing: ['ban-fishing'] },
      card: { type: 'hmpb', sheetNumber: 1 },
      ballotCastingMode: 'early_voting',
      multiplier: 3,
    },
    {
      ballotStyleGroupId: '2F',
      batchId: 'early-voting-batch',
      scannerId: 'scanner-ev',
      precinctId: 'precinct-1',
      votingMethod: 'absentee',
      votes: { fishing: ['ban-fishing'] },
      card: { type: 'hmpb', sheetNumber: 1 },
      ballotCastingMode: 'early_voting',
      multiplier: 4,
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile: mockEarlyVotingCvrs,
    store: workspace.store,
    pollingPlaceId: 'polling-place-1',
  });

  const tallyReportList = await getTallyReportResults(workspace.store, {
    groupBy: { groupByVotingMethod: true },
    filter: { precinctIds: ['precinct-1'] },
  });
  expect(tallyReportList).toHaveLength(3);
  const absenteeTallyReport = find(
    tallyReportList,
    (report) => report.votingMethod === 'absentee'
  );
  const precinctTallyReport = find(
    tallyReportList,
    (report) => report.votingMethod === 'precinct'
  );
  const earlyVotingTallyReport = find(
    tallyReportList,
    (report) => report.votingMethod === 'early_voting'
  );
  assert(earlyVotingTallyReport.hasPartySplits);
  assert(absenteeTallyReport.hasPartySplits);
  assert(precinctTallyReport.hasPartySplits);

  // early voting group includes both precinct and absentee ballots
  // from the early voting batch, split by party
  expect(earlyVotingTallyReport.cardCountsByParty).toEqual({
    '0': {
      bmd: [],
      hmpb: [3],
    },
    '1': {
      bmd: [],
      hmpb: [4],
    },
  });

  // election day ballot counts should be unchanged
  expect(absenteeTallyReport.cardCountsByParty).toEqual({
    '0': {
      bmd: [14],
      hmpb: [],
    },
    '1': {
      bmd: [14],
      hmpb: [],
    },
  });
  expect(precinctTallyReport.cardCountsByParty).toEqual(
    absenteeTallyReport.cardCountsByParty
  );
});

test('primary, partial write-in adjudication uses correct unadjudicated label', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachineWithEarlyVoting(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, election);

  // Regression test for https://github.com/votingworks/vxsuite/pull/8191
  // When one party has write-ins and another doesn't, the party without
  // write-ins must not leave stale "Write-In" entries that produce duplicate
  // rows on the tally report.
  const writeInContestId = 'aquarium-council-fish';

  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    {
      ballotStyleGroupId: '1M',
      batchId: 'batch-1',
      scannerId: 'scanner-1',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: {
        'zoo-council-mammal': ['zebra', 'lion', 'kangaroo'],
      },
      card: { type: 'bmd' },
      multiplier: 5,
    },
    {
      ballotStyleGroupId: '2F',
      batchId: 'batch-2',
      scannerId: 'scanner-1',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: {
        [writeInContestId]: ['manta-ray', 'write-in-0'],
      },
      card: { type: 'bmd' },
      multiplier: 5,
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile,
    store: workspace.store,
    pollingPlaceId: 'polling-place-1',
  });

  // Gather write-ins from the adjudication queue
  const unofficialCandidate = await apiClient.addWriteInCandidate({
    contestId: writeInContestId,
    name: 'Unofficial Fish',
  });
  const queue = await apiClient.getBallotAdjudicationQueue();
  const writeIns: Array<{ cvrId: string; optionId: string }> = [];
  for (const cvrId of queue) {
    const adjData = assertDefined(
      (await apiClient.claimAndLoadBallot({ cvrId })).unsafeUnwrap()
    ).data;
    const contest = adjData.contests.find(
      (c) => c.contestId === writeInContestId
    );
    if (!contest) continue;
    for (const option of contest.options) {
      if (option.writeInRecord) {
        writeIns.push({ cvrId, optionId: option.writeInRecord.optionId });
      }
    }
  }
  expect(writeIns).toHaveLength(5);

  // Adjudicate some, leaving 2 pending
  const NUM_ADJUDICATED = 3;
  for (const [i, writeIn] of writeIns.entries()) {
    if (i < NUM_ADJUDICATED) {
      (
        await apiClient.claimAndLoadBallot({ cvrId: writeIn.cvrId })
      ).unsafeUnwrap();
      expect(
        await apiClient.adjudicateCvr({
          cvrId: writeIn.cvrId,
          contests: [
            {
              contestId: writeInContestId,
              adjudicatedContestOptionById: {
                [writeIn.optionId]: {
                  type: 'write-in-option',
                  candidateName: unofficialCandidate.name,
                  candidateType: 'write-in-candidate',
                  hasVote: true,
                },
              },
            },
          ],
        })
      ).toEqual(ok());
    }
  }

  // Get tally report results
  const tallyReportList = await getTallyReportResults(workspace.store, {
    filter: {},
    groupBy: {},
  });
  expect(tallyReportList).toHaveLength(1);
  const [tallyReport] = tallyReportList;
  assert(tallyReport);
  assert(tallyReport.hasPartySplits);

  // The unadjudicated write-in entry should have the "Unadjudicated Write-In"
  // name, not the generic "Write-In" name
  const contestResults =
    tallyReport.scannedResults.contestResults[writeInContestId];
  assert(contestResults);
  assert(contestResults.contestType === 'candidate');
  const writeInTally = contestResults.tallies[Tabulation.PENDING_WRITE_IN_ID];
  expect(writeInTally).toBeDefined();
  expect(writeInTally?.name).toEqual(Tabulation.PENDING_WRITE_IN_NAME);
});

test('combined ballot primary, full election with crossover and adjudications', async () => {
  const electionDefinition =
    electionCombinedBallotPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachineWithEarlyVoting(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, election);

  await seedCombinedBallotPrimaryCvrsAndAdjudications({
    apiClient,
    electionId,
    store: workspace.store,
  });

  const tallyReports = await getTallyReportResults(workspace.store, {
    filter: {},
    groupBy: {},
  });
  expect(tallyReports).toHaveLength(1);
  const [report] = tallyReports;
  assert(report);
  assert(report.hasPartySplits);

  expect(report.contestIds).toEqual(election.contests.map((c) => c.id));

  expect(report.cardCountsByParty).toEqual({
    // 3 Dem-only (2 HMPB + 1 BMD) + 1 resolved crossover (HMPB, now Dem)
    'democratic-party': { bmd: [1], hmpb: [3] },
    // 2 Rep-only (HMPB)
    'republican-party': { bmd: [], hmpb: [2] },
    // 1 Lib-only (BMD card in the fixture)
    'libertarian-party': { bmd: [1], hmpb: [] },
  });

  expect(report.scannedResults.cardCounts).toEqual({
    // 2 BMD ballots (1 Dem + 1 Lib); remaining 8 are HMPB.
    bmd: [2],
    // 7 HMPB sheet 1 (5 partisan + 2 no-party from crossover/flipped Dem)
    // + 1 HMPB sheet 2 (nonpartisan-only ballot)
    hmpb: [7, 1],
    manual: 0,
  });

  expect(
    report.scannedResults.contestResults['governor-democratic']
  ).toMatchObject({
    tallies: {
      'alice-jones': { tally: 3 }, // happy-path Dem voters
      'bob-smith': { tally: 1 }, // resolved crossover restored its Dem vote
      'carol-white': { tally: 0 }, // unresolved crossover excludes partisan votes
      'dan-rivera': { tally: 0 }, // flipped Dem ballot lost its partisan vote
    },
  });
  expect(
    report.scannedResults.contestResults['governor-republican']
  ).toMatchObject({
    tallies: {
      'dave-wilson': { tally: 2 }, // happy-path Rep voters
      'ellen-brown': { tally: 0 }, // resolved crossover's Rep vote was adjudicated away
      'frank-lee': { tally: 0 }, // unresolved crossover excludes partisan votes
    },
  });
  expect(
    report.scannedResults.contestResults['governor-libertarian']
  ).toMatchObject({
    tallies: {
      'grace-kim': { tally: 1 }, // happy-path Lib voter
    },
  });

  expect(
    report.scannedResults.contestResults['circuit-court-judge']
  ).toMatchObject({
    ballots: 10,
    tallies: {
      // Every ballot voted nonpartisan, including crossover and nonpartisan-only
      'margaret-chen': { tally: 10 },
    },
  });
});

test('combined ballot primary, grouped by precinct', async () => {
  const electionDefinition =
    electionCombinedBallotPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachineWithEarlyVoting(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, election);

  // Two precincts with different ballot distributions to verify per-precinct
  // splits compose with per-party splits:
  //   precinct-1: 2 Dem-only + 1 Rep-only + 1 Crossover (4 total)
  //   precinct-2: 1 Dem-only + 2 Rep-only + 1 Lib-only + 1 Nonpartisan-only (5)
  const baseCvr: Omit<
    MockCastVoteRecordFile[number],
    'ballotStyleGroupId' | 'precinctId' | 'votes'
  > = {
    batchId: 'batch-1',
    scannerId: 'scanner-1',
    votingMethod: 'precinct',
    card: { type: 'hmpb', sheetNumber: 1 },
  };
  const p1: Pick<
    MockCastVoteRecordFile[number],
    'ballotStyleGroupId' | 'precinctId'
  > = {
    ballotStyleGroupId: 'ballot-style-1',
    precinctId: 'precinct-1',
  };
  const p2: Pick<
    MockCastVoteRecordFile[number],
    'ballotStyleGroupId' | 'precinctId'
  > = {
    ballotStyleGroupId: 'ballot-style-2',
    precinctId: 'precinct-2',
  };
  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    // precinct-1
    {
      ...baseCvr,
      ...p1,
      votes: {
        'governor-democratic': ['alice-jones'],
        'circuit-court-judge': ['margaret-chen'],
      },
      multiplier: 2,
    },
    {
      ...baseCvr,
      ...p1,
      votes: {
        'governor-republican': ['dave-wilson'],
        'circuit-court-judge': ['margaret-chen'],
      },
    },
    {
      ...baseCvr,
      ...p1,
      votes: {
        'governor-democratic': ['bob-smith'],
        'governor-republican': ['ellen-brown'],
        'circuit-court-judge': ['margaret-chen'],
      },
    },
    // precinct-2
    {
      ...baseCvr,
      ...p2,
      votes: {
        'governor-democratic': ['alice-jones'],
        'circuit-court-judge': ['margaret-chen'],
      },
    },
    {
      ...baseCvr,
      ...p2,
      votes: {
        'governor-republican': ['dave-wilson'],
        'circuit-court-judge': ['margaret-chen'],
      },
      multiplier: 2,
    },
    {
      ...baseCvr,
      ...p2,
      votes: {
        'governor-libertarian': ['grace-kim'],
        'circuit-court-judge': ['margaret-chen'],
      },
    },
    {
      ...baseCvr,
      ...p2,
      votes: { 'circuit-court-judge': ['margaret-chen'] },
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile,
    store: workspace.store,
    pollingPlaceId: 'polling-place-1',
  });

  const tallyReports = await getTallyReportResults(workspace.store, {
    filter: {},
    groupBy: { groupByPrecinct: true },
  });
  expect(tallyReports).toHaveLength(2);

  const precinct1Report = find(
    tallyReports,
    (report) => report.precinctId === 'precinct-1'
  );
  const precinct2Report = find(
    tallyReports,
    (report) => report.precinctId === 'precinct-2'
  );
  assert(precinct1Report.hasPartySplits);
  assert(precinct2Report.hasPartySplits);

  // precinct-1: 2 Dem + 1 Rep + 1 Crossover (no party).
  expect(precinct1Report.cardCountsByParty).toEqual({
    'democratic-party': { bmd: [], hmpb: [2] },
    'republican-party': { bmd: [], hmpb: [1] },
    'libertarian-party': { bmd: [], hmpb: [] },
  });
  expect(precinct1Report.scannedResults.cardCounts).toEqual({
    bmd: [],
    hmpb: [4], // 2 Dem + 1 Rep + 1 Crossover
    manual: 0,
  });
  expect(
    precinct1Report.scannedResults.contestResults['governor-democratic']
  ).toMatchObject({
    tallies: {
      'alice-jones': { tally: 2 },
      'bob-smith': { tally: 0 }, // crossover excludes partisan votes
    },
  });

  // precinct-2: 1 Dem + 2 Rep + 1 Lib + 1 Nonpartisan-only
  expect(precinct2Report.cardCountsByParty).toEqual({
    'democratic-party': { bmd: [], hmpb: [1] },
    'republican-party': { bmd: [], hmpb: [2] },
    'libertarian-party': { bmd: [], hmpb: [1] },
  });
  expect(precinct2Report.scannedResults.cardCounts).toEqual({
    bmd: [],
    hmpb: [5], // 1 Dem + 2 Rep + 1 Lib + 1 Nonpartisan-only
    manual: 0,
  });
  expect(
    precinct2Report.scannedResults.contestResults['circuit-court-judge']
  ).toMatchObject({
    ballots: 5, // every precinct-2 ballot voted nonpartisan
    tallies: {
      'margaret-chen': { tally: 5 },
    },
  });
});

test('combined ballot primary, crossover ballots write-ins excluded from partisan tallies', async () => {
  const electionDefinition =
    electionCombinedBallotPrimaryFixtures.readElectionDefinition();
  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachineWithEarlyVoting(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, electionDefinition.election);

  const { demCandidate, repCandidate } =
    await seedCombinedBallotPrimaryWriteIns({
      apiClient,
      electionId,
      store: workspace.store,
    });

  const tallyReports = await getTallyReportResults(workspace.store, {
    filter: {},
    groupBy: {},
  });
  const [report] = tallyReports;
  assert(report);
  assert(report.hasPartySplits);

  // The Dem voter's write-in shows up in the governor-democratic tally.
  expect(
    report.scannedResults.contestResults['governor-democratic']
  ).toMatchObject({
    tallies: {
      [demCandidate.id]: { tally: 1 },
    },
  });

  // The two crossover ballots' votes for governor-republican are all voided —
  // no ballots get counted toward the contest, and the write-in candidate
  // never gets added to the contest's tallies map.
  const repContest =
    report.scannedResults.contestResults['governor-republican'];
  assert(repContest?.contestType === 'candidate');
  expect(repContest.ballots).toEqual(0);
  expect(repContest.tallies[repCandidate.id]).toBeUndefined();
});

test('primary, filtered and grouped by polling place', async () => {
  const electionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
  const { election } = electionDefinition;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachine(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, election);

  // Precinct 1 and Precinct 4 are covered by different polling places and have
  // different ballot styles, so they see different congressional contests.
  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    {
      ballotStyleGroupId: '1-Ma',
      batchId: 'precinct-1-batch',
      scannerId: 'scanner-1',
      precinctId: 'precinct-c1-w1-1',
      pollingPlaceId: 'precinct-c1-w1-1-polling-place',
      votingMethod: 'precinct',
      votes: {},
      card: { type: 'bmd' },
      multiplier: 9,
    },
    {
      ballotStyleGroupId: '3-Ma',
      batchId: 'precinct-4-batch',
      scannerId: 'scanner-2',
      precinctId: 'precinct-c2',
      pollingPlaceId: 'precinct-c2-polling-place',
      votingMethod: 'precinct',
      votes: {},
      card: { type: 'bmd' },
      multiplier: 4,
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile,
    store: workspace.store,
    pollingPlaceId: 'precinct-c1-w1-1-polling-place',
  });

  const [report] = await getTallyReportResults(workspace.store, {
    filter: { pollingPlaceIds: ['precinct-c1-w1-1-polling-place'] },
    groupBy: {},
  });
  assert(report);
  assert(report.hasPartySplits);

  // only ballots scanned at that polling place are counted
  expect(report.cardCountsByParty).toEqual({
    '0': { bmd: [9], hmpb: [] },
    '1': { bmd: [], hmpb: [] },
  });

  // contests are scoped to those that could appear at that polling place, so
  // the congressional-2 and water-2 contests are excluded
  expect([...report.contestIds].sort()).toEqual([
    'congressional-1-fish',
    'congressional-1-mammal',
    'county-leader-fish',
    'county-leader-mammal',
    'water-1-fishing',
  ]);

  // grouping scopes each polling place's report the same way, and includes
  // the polling places that have no ballots
  const groupedReports = await getTallyReportResults(workspace.store, {
    filter: {},
    groupBy: { groupByPollingPlace: true },
  });
  expect(
    groupedReports.map((groupedReport) => {
      assert(groupedReport.hasPartySplits);
      return [
        groupedReport.pollingPlaceId,
        groupedReport.cardCountsByParty['0']?.bmd,
        groupedReport.contestIds.includes('congressional-1-mammal'),
        groupedReport.contestIds.includes('congressional-2-mammal'),
      ];
    })
  ).toEqual([
    ['precinct-c1-w1-1-polling-place', [9], true, false],
    ['precinct-c1-w1-2-polling-place', [], true, false],
    ['precinct-c1-w2-polling-place', [], true, false],
    ['precinct-c2-polling-place', [4], false, true],
  ]);

  // once a batch attribute is involved, they are left out
  const groupedReportsByBatch = await getTallyReportResults(workspace.store, {
    filter: {},
    groupBy: { groupByPollingPlace: true, groupByBatch: true },
  });
  expect(
    groupedReportsByBatch.map(({ pollingPlaceId, batchId }) => [
      pollingPlaceId,
      batchId,
    ])
  ).toEqual([
    ['precinct-c1-w1-1-polling-place', 'precinct-1-batch'],
    ['precinct-c2-polling-place', 'precinct-4-batch'],
  ]);
});

test('withholding unadjudicated central scan ballots from tallies', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;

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
  mockElectionManagerAuth(auth, election);

  const contestId = 'aquarium-council-fish';
  const fishPartyId = '1';
  const mockCastVoteRecordFile: MockCastVoteRecordFile = [
    {
      ballotStyleGroupId: '2F',
      batchId: 'batch-central-clean',
      scannerId: 'scanner-central',
      scannerMachineType: 'central',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: { [contestId]: ['manta-ray', 'pufferfish'] },
      card: { type: 'bmd' },
      multiplier: 4,
    },
    {
      ballotStyleGroupId: '2F',
      batchId: 'batch-central-write-in',
      scannerId: 'scanner-central',
      scannerMachineType: 'central',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: { [contestId]: ['manta-ray', 'write-in-0'] },
      card: { type: 'bmd' },
      multiplier: 3,
    },
    {
      ballotStyleGroupId: '2F',
      batchId: 'batch-precinct-write-in',
      scannerId: 'scanner-precinct',
      scannerMachineType: 'precinct',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: { [contestId]: ['manta-ray', 'write-in-0'] },
      card: { type: 'bmd' },
      multiplier: 2,
    },
    {
      ballotStyleGroupId: '2F',
      batchId: 'batch-legacy-write-in',
      scannerId: 'scanner-legacy',
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: { [contestId]: ['manta-ray', 'write-in-0'] },
      card: { type: 'bmd' },
      multiplier: 1,
    },
  ];
  const cvrIds = addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile,
    store: workspace.store,
    pollingPlaceId: 'polling-place-1',
  });
  // records expand in order: 4 clean, then 3 central write-in, ...
  const withheldCvrIds = cvrIds.slice(4, 7);

  function getFishTallyReport(
    tallyReportList: Awaited<ReturnType<typeof getTallyReportResults>>
  ) {
    expect(tallyReportList).toHaveLength(1);
    const [tallyReport] = tallyReportList;
    assert(tallyReport);
    assert(tallyReport.hasPartySplits);
    const contestResults = tallyReport.scannedResults.contestResults[contestId];
    assert(contestResults);
    assert(contestResults.contestType === 'candidate');
    return { tallyReport, contestResults };
  }

  const { tallyReport, contestResults } = getFishTallyReport(
    await getTallyReportResults(workspace.store, { filter: {}, groupBy: {} })
  );

  // withheld ballots are excluded from the tally report's card counts and
  // contest results, while precinct and legacy (unknown scanner type) write-in
  // ballots still count
  expect(tallyReport.cardCountsByParty[fishPartyId]).toEqual({
    bmd: [7],
    hmpb: [],
    manual: undefined,
  });
  expect(contestResults.ballots).toEqual(7);
  expect(contestResults.tallies['manta-ray']?.tally).toEqual(7);
  expect(contestResults.tallies['pufferfish']?.tally).toEqual(4);
  expect(contestResults.tallies[Tabulation.PENDING_WRITE_IN_ID]?.tally).toEqual(
    3
  );

  // ballot counts still include the withheld ballots
  expect(await apiClient.getTotalBallotCount()).toEqual(10);

  // the write-in adjudication summary still includes the withheld ballots'
  // pending write-ins
  const writeInSummary = getElectionWriteInSummary(workspace.store);
  expect(
    writeInSummary.contestWriteInSummaries[contestId]?.pendingTally
  ).toEqual(6);

  // adjudicate the withheld ballots
  const unofficialCandidate = await apiClient.addWriteInCandidate({
    contestId,
    name: 'Unofficial Fish',
  });
  for (const cvrId of withheldCvrIds) {
    (await apiClient.claimAndLoadBallot({ cvrId })).unsafeUnwrap();
    expect(
      await apiClient.adjudicateCvr({
        cvrId,
        contests: [
          {
            contestId,
            adjudicatedContestOptionById: {
              'write-in-0': {
                type: 'write-in-option',
                candidateName: unofficialCandidate.name,
                candidateType: 'write-in-candidate',
                hasVote: true,
              },
            },
          },
        ],
      })
    ).toEqual(ok());
  }

  const afterAdjudication = getFishTallyReport(
    await getTallyReportResults(workspace.store, { filter: {}, groupBy: {} })
  );
  expect(afterAdjudication.tallyReport.cardCountsByParty[fishPartyId]).toEqual({
    bmd: [10],
    hmpb: [],
    manual: undefined,
  });
  expect(afterAdjudication.contestResults.ballots).toEqual(10);
  expect(afterAdjudication.contestResults.tallies['manta-ray']?.tally).toEqual(
    10
  );
  expect(
    afterAdjudication.contestResults.tallies[unofficialCandidate.id]?.tally
  ).toEqual(3);
  expect(
    afterAdjudication.contestResults.tallies[Tabulation.PENDING_WRITE_IN_ID]
      ?.tally
  ).toEqual(3);
  expect(await apiClient.getTotalBallotCount()).toEqual(10);
});

test('withholding setting disabled: unadjudicated central scan ballots count immediately', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;

  const { apiClient, auth, workspace } = buildTestEnvironment();
  const electionId = await configureMachine(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, election);

  const contestId = 'aquarium-council-fish';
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
        votes: { [contestId]: ['manta-ray', 'write-in-0'] },
        card: { type: 'bmd' },
        multiplier: 3,
      },
    ],
    store: workspace.store,
    pollingPlaceId: 'polling-place-1',
  });

  const tallyReportList = await getTallyReportResults(workspace.store, {
    filter: {},
    groupBy: {},
  });
  expect(tallyReportList).toHaveLength(1);
  const [tallyReport] = tallyReportList;
  assert(tallyReport);
  assert(tallyReport.hasPartySplits);
  const contestResults = tallyReport.scannedResults.contestResults[contestId];
  assert(contestResults);
  assert(contestResults.contestType === 'candidate');
  expect(contestResults.ballots).toEqual(3);
  expect(contestResults.tallies['manta-ray']?.tally).toEqual(3);
});
