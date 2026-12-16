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
import { readFileSync } from 'node:fs';
import { LogEventId } from '@votingworks/logging';
import {
  DEFAULT_SYSTEM_SETTINGS,
  formatBallotHash,
  Tabulation,
} from '@votingworks/types';
import type { Client } from '@votingworks/grout';
import { assertDefined, err, ok } from '@votingworks/basics';
import { suppressingConsoleOutput } from '@votingworks/test-utils';
import { mockFileName, parseCsv } from '../test/csv.ts';
import {
  attachUsbDrive,
  buildTestEnvironment,
  configureMachine,
  devsdb,
  mockElectionManagerAuth,
} from '../test/app.ts';
import {
  type MockCastVoteRecordFile,
  addMockCvrFileToStore,
} from '../test/mock_cvr_file.ts';
import { seedCombinedBallotPrimaryCvrsAndAdjudications } from '../test/combined_ballot_primary_fixture.ts';
import type { Api } from './app.ts';
import type { AdjudicatedCvrContest } from './types.ts';
import { generateReportPath } from './util/filenames.ts';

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

async function getParsedExport({
  apiClient,
  groupBy,
  filter,
}: {
  apiClient: Client<Api>;
  groupBy: Tabulation.GroupBy;
  filter: Tabulation.Filter;
}): Promise<ReturnType<typeof parseCsv>> {
  const filename = mockFileName();
  const exportResult = await apiClient.exportTallyReportCsv({
    filename,
    groupBy,
    filter,
  });
  const [filePath] = exportResult.unsafeUnwrap();
  return parseCsv(readFileSync(filePath!, 'utf-8').toString());
}

test('exports expected results for full election', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionTwoPartyPrimaryFixtures;

  const { apiClient, auth, logger, usbPlatform } = buildTestEnvironment();
  await configureMachineWithEarlyVoting(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  await attachUsbDrive(apiClient, usbPlatform);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  const filename = mockFileName();
  const exportResult = await apiClient.exportTallyReportCsv({
    filter: {},
    groupBy: {},
    filename,
  });
  expect(exportResult).toEqual(ok(expect.anything()));
  const usbRelativeReportPath = generateReportPath(
    electionDefinition,
    filename
  );
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.FileSaved,
    'election_manager',
    {
      disposition: 'success',
      path: usbRelativeReportPath,
      message: `Saved tally report CSV file to ${usbRelativeReportPath} on the USB drive.`,
    }
  );

  const [filePath] = exportResult.unsafeUnwrap();
  const fileContent = readFileSync(filePath!, 'utf-8').toString();
  const { metadata, headers, rows } = parseCsv(fileContent);
  expect(metadata).toEqual({
    title: 'test-file-name',
    ballotHash: formatBallotHash(electionDefinition.ballotHash),
  });
  expect(headers).toEqual([
    'Contest',
    'Contest ID',
    'Selection',
    'Selection ID',
    'Total Votes',
  ]);

  const bestAnimalMammalExpectedValues: Record<string, string> = {
    horse: '4',
    otter: '4',
    fox: '36',
    overvotes: '8',
    undervotes: '4',
    'ballots-cast': '56',
  };
  const bestAnimalMammalRows = rows.filter(
    (row) => row['Contest ID'] === 'best-animal-mammal'
  );
  expect(bestAnimalMammalRows).toHaveLength(6);
  for (const [selectionId, votes] of Object.entries(
    bestAnimalMammalExpectedValues
  )) {
    expect(votes).toEqual(bestAnimalMammalExpectedValues[selectionId]);
  }

  const fishingExpectedValues: Record<string, string> = {
    'ban-fishing': '8',
    'allow-fishing': '8',
    'regulate-fishing': '8',
    overvotes: '8',
    undervotes: '80',
    'ballots-cast': '112',
  };
  const fishingRows = rows.filter((row) => row['Contest ID'] === 'fishing');
  expect(fishingRows).toHaveLength(6);
  for (const [selectionId, votes] of Object.entries(fishingExpectedValues)) {
    expect(votes).toEqual(fishingExpectedValues[selectionId]);
  }
});

test('logs failure if export fails for some reason', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionTwoPartyPrimaryFixtures;

  const { apiClient, auth, logger, usbPlatform } = buildTestEnvironment();
  await configureMachineWithEarlyVoting(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  await attachUsbDrive(apiClient, usbPlatform);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  usbPlatform.removeDrive(devsdb);
  const filename = mockFileName();
  const failedExportResult = await apiClient.exportTallyReportCsv({
    filter: {},
    groupBy: {},
    filename,
  });
  expect(failedExportResult).toEqual(err(expect.anything()));
  const usbRelativeReportPath = generateReportPath(
    electionDefinition,
    filename
  );
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.FileSaved,
    'election_manager',
    {
      disposition: 'failure',
      path: usbRelativeReportPath,
      message: `Failed to save tally report CSV file to ${usbRelativeReportPath} on the USB drive.`,
    }
  );
});

test('combined ballot primary: crossover, nonpartisan-only, and adjudicated ballots', async () => {
  const electionDefinition =
    electionCombinedBallotPrimaryFixtures.readElectionDefinition();
  const { apiClient, auth, workspace, usbPlatform } = buildTestEnvironment();
  const electionId = await configureMachineWithEarlyVoting(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, electionDefinition.election);
  await attachUsbDrive(apiClient, usbPlatform);

  await seedCombinedBallotPrimaryCvrsAndAdjudications({
    apiClient,
    electionId,
    store: workspace.store,
  });

  const { headers, rows } = await getParsedExport({
    apiClient,
    filter: {},
    groupBy: {},
  });
  expect(headers).toEqual([
    'Contest',
    'Contest ID',
    'Selection',
    'Selection ID',
    'Total Votes',
  ]);

  function totalVotesBySelectionId(contestId: string): Record<string, string> {
    return Object.fromEntries(
      rows
        .filter((row) => row['Contest ID'] === contestId)
        .map((row) => [row['Selection ID'], row['Total Votes']])
    );
  }

  // 3 happy Dem (alice-jones) +
  // 1 crossover converted to Dem (bob-smith) +
  // 1 crossover converted to nonpartisan only +
  // 1 crossover
  //
  // Last two shouldn't count, even as undervotes
  //
  expect(totalVotesBySelectionId('governor-democratic')).toEqual({
    'alice-jones': '3',
    'bob-smith': '1',
    'carol-white': '0',
    'dan-rivera': '0',
    'emily-tran': '0',
    overvotes: '0',
    undervotes: '0',
    'ballots-cast': '4',
  });

  // 2 happy Rep (dave-wilson) +
  // 1 crossover converted to Dem +
  // 1 crossover converted to nonpartisan only +
  // 1 crossover
  //
  // Last three shouldn't count, even as undervotes
  //
  expect(totalVotesBySelectionId('governor-republican')).toEqual({
    'dave-wilson': '2',
    'ellen-brown': '0',
    'frank-lee': '0',
    overvotes: '0',
    undervotes: '0',
    'ballots-cast': '2',
  });

  expect(totalVotesBySelectionId('governor-libertarian')).toEqual({
    'grace-kim': '1',
    'henry-park': '0',
    overvotes: '0',
    undervotes: '0',
    'ballots-cast': '1',
  });

  // Every one of the 10 ballots — single-party, nonpartisan-only,
  // crossover (resolved + unresolved), and flipped — votes nonpartisan.
  expect(totalVotesBySelectionId('circuit-court-judge')).toEqual({
    'margaret-chen': '10',
    'donald-harper': '0',
    'lisa-ramirez': '0',
    overvotes: '0',
    undervotes: '0',
    'ballots-cast': '10',
  });
});

test('rejects party filter or party grouping', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { apiClient, auth, usbPlatform } = buildTestEnvironment();
  await configureMachineWithEarlyVoting(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);
  await attachUsbDrive(apiClient, usbPlatform);

  await suppressingConsoleOutput(async () => {
    await expect(
      apiClient.exportTallyReportCsv({
        filename: mockFileName(),
        filter: { partyIds: ['0'] },
        groupBy: {},
      })
    ).rejects.toThrow('Filter by party not supported in CSV export');

    await expect(
      apiClient.exportTallyReportCsv({
        filename: mockFileName(),
        filter: {},
        groupBy: { groupByParty: true },
      })
    ).rejects.toThrow('Group by party not supported in CSV export');
  });
});

test('incorporates wia and manual data (grouping by voting method)', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const { castVoteRecordExport } =
    electionGridLayoutNewHampshireTestBallotFixtures;
  const { election } = electionDefinition;

  const { apiClient, auth, usbPlatform, workspace } = buildTestEnvironment();
  const electionId = await configureMachineWithEarlyVoting(
    apiClient,
    auth,
    electionDefinition
  );
  mockElectionManagerAuth(auth, electionDefinition.election);

  await attachUsbDrive(apiClient, usbPlatform);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  const groupBy: Tabulation.GroupBy = {
    groupByVotingMethod: true,
  };
  const candidateContestId =
    'State-Representatives-Hillsborough-District-34-b1012d38';

  // add early voting CVRs with write-in votes
  const mockEarlyVotingCvrs: MockCastVoteRecordFile = [
    {
      ballotStyleGroupId: election.ballotStyles[0]!.groupId,
      batchId: 'early-voting-batch',
      scannerId: 'scanner-early-voting-1',
      precinctId: election.precincts[0]!.id,
      votingMethod: 'precinct',
      votes: { [candidateContestId]: ['write-in-0'] },
      card: { type: 'hmpb', sheetNumber: 1 },
      ballotCastingMode: 'early_voting',
      multiplier: 10,
    },
    {
      ballotStyleGroupId: election.ballotStyles[0]!.groupId,
      batchId: 'early-voting-batch',
      scannerId: 'scanner-early-voting-1',
      precinctId: election.precincts[0]!.id,
      votingMethod: 'absentee',
      votes: { [candidateContestId]: ['write-in-0'] },
      card: { type: 'hmpb', sheetNumber: 1 },
      ballotCastingMode: 'early_voting',
      multiplier: 5,
    },
  ];
  addMockCvrFileToStore({
    electionId,
    mockCastVoteRecordFile: mockEarlyVotingCvrs,
    store: workspace.store,
    pollingPlaceId: 'polling-place-1',
  });
  const officialCandidateId = 'Obadiah-Carrigan-5c95145a';
  const officialCandidateName = 'Obadiah Carrigan';

  function rowExists(
    rows: ReturnType<typeof parseCsv>['rows'],
    {
      selection,
      selectionId,
      votingMethod,
      totalVotes,
      scannedVotes,
      manualVotes,
    }: {
      selection: string;
      selectionId: string;
      votingMethod: string;
      totalVotes: number;
      scannedVotes?: number;
      manualVotes?: number;
    }
  ): boolean {
    return rows.some(
      (row) =>
        row['Selection'] === selection &&
        row['Selection ID'] === selectionId &&
        row['Voting Method'] === votingMethod &&
        row['Total Votes'] === totalVotes.toString() &&
        (!scannedVotes || row['Scanned Votes'] === scannedVotes.toString()) &&
        (!manualVotes || row['Manual Votes'] === manualVotes.toString())
    );
  }

  // check initial export, without wia and manual data
  const { headers: headersInitial, rows: rowsInitial } = await getParsedExport({
    apiClient,
    filter: {},
    groupBy,
  });
  expect(headersInitial).toEqual([
    'Voting Method',
    'Contest',
    'Contest ID',
    'Selection',
    'Selection ID',
    'Total Votes',
  ]);

  // initial official candidate counts
  expect(
    rowExists(rowsInitial, {
      selection: officialCandidateName,
      selectionId: officialCandidateId,
      votingMethod: 'Precinct',
      totalVotes: 30,
    })
  ).toBeTruthy();
  expect(
    rowExists(rowsInitial, {
      selection: officialCandidateName,
      selectionId: officialCandidateId,
      votingMethod: 'Precinct',
      totalVotes: 30,
    })
  ).toBeTruthy();

  // initial generic write-in counts
  expect(
    rowExists(rowsInitial, {
      selection: Tabulation.PENDING_WRITE_IN_NAME,
      selectionId: Tabulation.PENDING_WRITE_IN_ID,
      votingMethod: 'Precinct',
      totalVotes: 28,
    })
  ).toBeTruthy();
  expect(
    rowExists(rowsInitial, {
      selection: Tabulation.PENDING_WRITE_IN_NAME,
      selectionId: Tabulation.PENDING_WRITE_IN_ID,
      votingMethod: 'Early Voting',
      totalVotes: 15,
    })
  ).toBeTruthy();
  expect(
    rowExists(rowsInitial, {
      selection: Tabulation.PENDING_WRITE_IN_NAME,
      selectionId: Tabulation.PENDING_WRITE_IN_ID,
      votingMethod: 'Absentee',
      totalVotes: 28,
    })
  ).toBeTruthy();

  // adjudicate write-ins for unofficial candidate
  const writeInCandidate = await apiClient.addWriteInCandidate({
    contestId: candidateContestId,
    name: 'Mr. Pickles',
  });
  const queue = await apiClient.getBallotAdjudicationQueue();
  for (const cvrId of queue) {
    const adjData = assertDefined(
      (await apiClient.claimAndLoadBallot({ cvrId })).unsafeUnwrap()
    ).data;
    const contest = adjData.contests.find(
      (c) => c.contestId === candidateContestId
    );
    if (!contest) continue;
    (await apiClient.claimAndLoadBallot({ cvrId })).unsafeUnwrap();
    const contests: AdjudicatedCvrContest[] = contest.options
      .filter((option) => option.writeInRecord)
      .map((option) => ({
        contestId: candidateContestId,
        adjudicatedContestOptionById: {
          [option.writeInRecord!.optionId]: {
            type: 'write-in-option',
            candidateName: writeInCandidate.name,
            candidateType: 'write-in-candidate',
            hasVote: true,
          },
        },
      }));
    expect(await apiClient.adjudicateCvr({ cvrId, contests })).toEqual(ok());
  }

  // add manual data
  const manualOnlyWriteInCandidate = await apiClient.addWriteInCandidate({
    contestId: candidateContestId,
    name: 'Ms. Bean',
  });
  await apiClient.setManualResults({
    precinctId: election.precincts[0]!.id,
    votingMethod: 'absentee',
    ballotStyleGroupId: election.ballotStyles[0]!.groupId,
    manualResults: buildManualResultsFixture({
      election,
      ballotCount: 20,
      contestResultsSummaries: {
        [candidateContestId]: {
          type: 'candidate',
          ballots: 20,
          overvotes: 0,
          undervotes: 0,
          officialOptionTallies: {
            [officialCandidateId]: 10,
          },
          writeInOptionTallies: {
            [writeInCandidate.id]: {
              name: writeInCandidate.name,
              tally: 5,
            },
            [manualOnlyWriteInCandidate.id]: {
              name: manualOnlyWriteInCandidate.name,
              tally: 5,
            },
          },
        },
      },
    }),
  });

  // check final export, with wia and manual data
  const { headers: headersFinal, rows: rowsFinal } = await getParsedExport({
    apiClient,
    filter: {},
    groupBy,
  });
  expect(headersFinal).toEqual([
    'Voting Method',
    'Contest',
    'Contest ID',
    'Selection',
    'Selection ID',
    'Manual Votes',
    'Scanned Votes',
    'Total Votes',
  ]);

  // final official candidate counts
  expect(
    rowExists(rowsFinal, {
      selection: officialCandidateName,
      selectionId: officialCandidateId,
      votingMethod: 'Precinct',
      manualVotes: 0,
      scannedVotes: 30,
      totalVotes: 30,
    })
  ).toBeTruthy();
  expect(
    rowExists(rowsFinal, {
      selection: officialCandidateName,
      selectionId: officialCandidateId,
      votingMethod: 'Absentee',
      manualVotes: 10,
      scannedVotes: 30,
      totalVotes: 40,
    })
  ).toBeTruthy(); // manual data reflected

  // adjudicated write-in candidate counts
  expect(
    rowExists(rowsFinal, {
      selection: `${writeInCandidate.name} (Write-In)`,
      selectionId: writeInCandidate.id,
      votingMethod: 'Precinct',
      manualVotes: 0,
      scannedVotes: 28,
      totalVotes: 28,
    })
  ).toBeTruthy();
  expect(
    rowExists(rowsFinal, {
      selection: `${writeInCandidate.name} (Write-In)`,
      selectionId: writeInCandidate.id,
      votingMethod: 'Early Voting',
      manualVotes: 0,
      scannedVotes: 15,
      totalVotes: 15,
    })
  ).toBeTruthy();
  expect(
    rowExists(rowsFinal, {
      selection: `${writeInCandidate.name} (Write-In)`,
      selectionId: writeInCandidate.id,
      votingMethod: 'Absentee',
      manualVotes: 5,
      scannedVotes: 28,
      totalVotes: 33,
    })
  ).toBeTruthy();

  // manual-only write-in candidate counts
  expect(
    rowExists(rowsFinal, {
      selection: `${manualOnlyWriteInCandidate.name} (Write-In)`,
      selectionId: manualOnlyWriteInCandidate.id,
      votingMethod: 'Absentee',
      manualVotes: 5,
      scannedVotes: 0,
      totalVotes: 5,
    })
  ).toBeTruthy();

  // pending write-in counts should be gone
  expect(
    rowsFinal.some(
      (r) =>
        r['Contest ID'] === candidateContestId &&
        r['Selection ID'] === Tabulation.PENDING_WRITE_IN_ID
    )
  ).toBeFalsy();
});

test('exports ballot styles grouped by language agnostic parent in multi-language elections', async () => {
  const electionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
  const { castVoteRecordExport } = electionPrimaryPrecinctSplitsFixtures;

  const { apiClient, auth, logger, usbPlatform } = buildTestEnvironment();
  await configureMachineWithEarlyVoting(apiClient, auth, electionDefinition);
  mockElectionManagerAuth(auth, electionDefinition.election);

  await attachUsbDrive(apiClient, usbPlatform);

  const loadFileResult = await apiClient.addCastVoteRecordFile({
    path: castVoteRecordExport.asDirectoryPath(),
  });
  loadFileResult.assertOk('load file failed');

  const filename = mockFileName();
  const exportResult = await apiClient.exportTallyReportCsv({
    filter: {},
    groupBy: { groupByBallotStyle: true },
    filename,
  });
  expect(exportResult).toEqual(ok(expect.anything()));
  const usbRelativeReportPath = generateReportPath(
    electionDefinition,
    filename
  );
  expect(logger.log).toHaveBeenLastCalledWith(
    LogEventId.FileSaved,
    'election_manager',
    {
      disposition: 'success',
      path: usbRelativeReportPath,
      message: `Saved tally report CSV file to ${usbRelativeReportPath} on the USB drive.`,
    }
  );

  const [filePath] = exportResult.unsafeUnwrap();
  const fileContent = readFileSync(assertDefined(filePath), 'utf-8').toString();
  const { headers, rows } = parseCsv(fileContent);
  expect(headers).toEqual([
    'Party',
    'Party ID',
    'Ballot Style ID',
    'Contest',
    'Contest ID',
    'Selection',
    'Selection ID',
    'Total Votes',
  ]);
  const ballotStyle1MaRows = rows.filter(
    (row) => row['Ballot Style ID'] === '1-Ma'
  );
  const ballotStyle4MaRows = rows.filter(
    (row) => row['Ballot Style ID'] === '4-Ma'
  );
  const ballotStyle4fRows = rows.filter(
    (row) => row['Ballot Style ID'] === '4-F'
  );
  expect(ballotStyle1MaRows).toHaveLength(19);
  expect(ballotStyle4MaRows).toHaveLength(19);
  expect(ballotStyle4fRows).toHaveLength(18);
});

test.each([
  { redactLowBallotCounts: undefined, expectedTotal: 'REDACTED' },
  {
    redactLowBallotCounts: false,
    expectedTotal: expect.stringMatching(/^\d+$/),
  },
])(
  'CSV export redaction honors redactLowBallotCounts: $redactLowBallotCounts',
  async ({ redactLowBallotCounts, expectedTotal }) => {
    const electionDefinition =
      electionTwoPartyPrimaryFixtures.readElectionDefinition();
    const { castVoteRecordExport } = electionTwoPartyPrimaryFixtures;

    const { apiClient, auth, logger, usbPlatform } = buildTestEnvironment();
    await configureMachine(apiClient, auth, electionDefinition, {
      systemSettings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        tallyReportMinimumBallotCount: 10_000,
        redactTallyReportsBelowMinimumBallotCount: true,
      },
    });
    mockElectionManagerAuth(auth, electionDefinition.election);
    await attachUsbDrive(apiClient, usbPlatform);
    (
      await apiClient.addCastVoteRecordFile({
        path: castVoteRecordExport.asDirectoryPath(),
      })
    ).assertOk('load file failed');

    const exportResult = await apiClient.exportTallyReportCsv({
      filename: mockFileName(),
      filter: {},
      groupBy: {},
      redactLowBallotCounts,
    });
    const [filePath] = exportResult.unsafeUnwrap();
    const { rows } = parseCsv(readFileSync(filePath!, 'utf-8').toString());
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row['Total Votes']).toEqual(
        row['Selection ID'] === 'ballots-cast'
          ? expect.stringMatching(/^\d+$/)
          : expectedTotal
      );
    }
    expect(logger.log).lastCalledWith(
      LogEventId.FileSaved,
      'election_manager',
      expect.objectContaining({
        message:
          redactLowBallotCounts === false
            ? expect.stringContaining(
                'Results below the minimum ballot count were not redacted.'
              )
            : expect.not.stringContaining('not redacted'),
      })
    );
  }
);
