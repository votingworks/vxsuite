import { beforeAll, describe, expect, test } from 'vitest';
import {
  electionFamousNames2021Fixtures,
  electionStraightPartyFixtures,
  electionTwoPartyPrimaryFixtures,
  electionWithMsEitherNeitherFixtures,
  readElectionCombinedBallotPrimary,
} from '@votingworks/fixtures';
import { assert, assertDefined, find, typedAs } from '@votingworks/basics';
import {
  CVR,
  Tabulation,
  type YesNoContest,
  safeParseJson,
  CastVoteRecordExportFileName,
  type CandidateContest,
  BallotType,
  type BallotStyleGroupId,
  getGroupIdFromBallotStyleId,
  DEV_MACHINE_ID,
  type Election,
} from '@votingworks/types';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  getBallotCount,
  getBallotStyleIdPartyIdLookup,
  getEmptyElectionResults,
  extractGroupSpecifier,
  tabulateCastVoteRecords,
  getOfficialCandidateNameLookup,
  combineManualElectionResults,
  buildManualResultsFixture,
  buildElectionResultsFixture,
  type ContestResultsSummaries,
  combineCardCounts,
  convertManualElectionResults,
  combineElectionResults,
  mergeWriteInTallies,
  getGroupKey,
  getGroupSpecifierFromGroupKey,
  getScannedBallotCount,
  getHmpbBallotCount,
  getBmdBallotCount,
  combineCandidateContestResults,
  buildContestResultsFixture,
  areContestResultsValid,
  combineAndDecodeCompressedElectionResults,
  getScannedBallotCountForSheet,
} from './tabulation.ts';
import { partisanContests } from './combined_ballot_primary.ts';
import {
  convertCastVoteRecordMarkMetricsToMarkScores,
  convertCastVoteRecordVotesToTabulationVotes,
  getCastVoteRecordBallotType,
  getCurrentSnapshot,
  getExportedCastVoteRecordIds,
  getOriginalSnapshot,
} from '../cast_vote_records.ts';
import { compressAndEncodeTally } from './compressed_tallies.ts';
import {
  ALL_PRECINCTS_SELECTION,
  singlePrecinctSelectionFor,
} from '../precinct_selection.ts';

const GROUP_KEY = getGroupKey({}, {});

function castVoteRecordToTabulationCastVoteRecord(
  castVoteRecord: CVR.CVR
): Tabulation.CastVoteRecord {
  return {
    ballotStyleGroupId: getGroupIdFromBallotStyleId({
      ballotStyleId: castVoteRecord.BallotStyleId,
      election: electionTwoPartyPrimaryFixtures.readElection(),
    }),
    batchId: castVoteRecord.BatchId,
    card: castVoteRecord.BallotSheetId
      ? // oxlint-disable-next-line vx/gts-safe-number-parse
        { type: 'hmpb', sheetNumber: Number(castVoteRecord.BallotSheetId) }
      : { type: 'bmd' },
    partyId: castVoteRecord.PartyIds?.[0],
    precinctId: castVoteRecord.BallotStyleUnitId,
    scannerId: castVoteRecord.CreatingDeviceId,
    votes: convertCastVoteRecordVotesToTabulationVotes(
      assertDefined(getCurrentSnapshot(castVoteRecord))
    ),
    markScores: castVoteRecord.BallotSheetId
      ? convertCastVoteRecordMarkMetricsToMarkScores(
          assertDefined(getOriginalSnapshot(castVoteRecord))
        )
      : undefined,
    votingMethod: assertDefined(getCastVoteRecordBallotType(castVoteRecord)),
  };
}

async function readCastVoteRecordExport(
  exportDirectoryPath: string
): Promise<Tabulation.CastVoteRecord[]> {
  const castVoteRecordIds =
    await getExportedCastVoteRecordIds(exportDirectoryPath);
  const castVoteRecords: CVR.CVR[] = [];
  for (const castVoteRecordId of [...castVoteRecordIds].sort()) {
    const castVoteRecordDirectoryPath = join(
      exportDirectoryPath,
      castVoteRecordId
    );
    const castVoteRecordReport = safeParseJson(
      readFileSync(
        join(
          castVoteRecordDirectoryPath,
          CastVoteRecordExportFileName.CAST_VOTE_RECORD_REPORT
        ),
        'utf-8'
      ),
      CVR.CastVoteRecordReportSchema
    ).unsafeUnwrap();
    const castVoteRecord = assertDefined(castVoteRecordReport.CVR?.[0]);
    castVoteRecords.push(castVoteRecord);
  }
  return castVoteRecords.map(castVoteRecordToTabulationCastVoteRecord);
}

test('getEmptyElectionResult', () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();

  const emptyElectionResult = getEmptyElectionResults(election);

  // has results for all contests
  for (const contest of election.contests) {
    expect(emptyElectionResult.contestResults[contest.id]).toBeDefined();
  }

  // check an empty yes-no contest
  const fishingContest = find(
    election.contests,
    (c): c is YesNoContest => c.id === 'fishing'
  );
  expect(emptyElectionResult.contestResults[fishingContest.id]).toEqual({
    contestId: fishingContest.id,
    contestType: 'yesno',
    overvotes: 0,
    undervotes: 0,
    ballots: 0,
    tallies: Object.fromEntries(fishingContest.options.map((o) => [o.id, 0])),
  });

  // fishing has 3 options: ban-fishing, allow-fishing, regulate-fishing
  expect(Object.keys(emptyElectionResult.contestResults['fishing']!)).toEqual([
    'contestId',
    'contestType',
    'overvotes',
    'undervotes',
    'ballots',
    'tallies',
  ]);
  const fishingTallies = (
    emptyElectionResult.contestResults[
      'fishing'
    ] as Tabulation.YesNoContestResults
  ).tallies;
  expect(Object.keys(fishingTallies)).toEqual([
    'ban-fishing',
    'allow-fishing',
    'regulate-fishing',
  ]);
  expect(fishingTallies['ban-fishing']).toEqual(0);
  expect(fishingTallies['allow-fishing']).toEqual(0);
  expect(fishingTallies['regulate-fishing']).toEqual(0);

  // check an empty candidate contests
  const zooCouncilMammalContest = find(
    election.contests,
    (c) => c.id === 'zoo-council-mammal'
  );
  expect(
    emptyElectionResult.contestResults[zooCouncilMammalContest.id]
  ).toEqual({
    contestId: 'zoo-council-mammal',
    contestType: 'candidate',
    votesAllowed: 3,
    ballots: 0,
    undervotes: 0,
    overvotes: 0,
    tallies: {
      elephant: {
        id: 'elephant',
        name: 'Elephant',
        tally: 0,
      },
      kangaroo: {
        id: 'kangaroo',
        name: 'Kangaroo',
        tally: 0,
      },
      lion: {
        id: 'lion',
        name: 'Lion',
        tally: 0,
      },
      zebra: {
        id: 'zebra',
        name: 'Zebra',
        tally: 0,
      },
      'write-in': {
        id: 'write-in',
        isWriteIn: true,
        name: 'Write-In',
        tally: 0,
      },
    },
  });
});

test('tabulating regulate-fishing increments only the regulate-fishing tally', async () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();

  const someMetadata = {
    ballotStyleGroupId: '1M' as BallotStyleGroupId,
    precinctId: 'precinct-1',
    votingMethod: BallotType.Precinct,
    batchId: 'batch-1',
    scannerId: 'scanner-1',
  } as const;

  const results = (
    await tabulateCastVoteRecords({
      cvrs: [
        {
          card: { type: 'bmd' },
          votes: { fishing: ['regulate-fishing'] },
          ...someMetadata,
        },
      ],
      election,
    })
  )[GROUP_KEY];

  assert(results);
  const fishingResults = results.contestResults[
    'fishing'
  ] as Tabulation.YesNoContestResults;
  expect(fishingResults.ballots).toEqual(1);
  expect(fishingResults.undervotes).toEqual(0);
  expect(fishingResults.overvotes).toEqual(0);
  expect(fishingResults.tallies['regulate-fishing']).toEqual(1);
  expect(fishingResults.tallies['ban-fishing']).toEqual(0);
  expect(fishingResults.tallies['allow-fishing']).toEqual(0);
});

test('getEmptyElectionResults without generic write-in', () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();

  const emptyElectionResult = getEmptyElectionResults(election, false);
  // check an empty candidate contest
  const zooCouncilMammalContest = find(
    election.contests,
    (c) => c.id === 'zoo-council-mammal'
  );
  expect(
    emptyElectionResult.contestResults[zooCouncilMammalContest.id]!
  ).toEqual({
    contestId: 'zoo-council-mammal',
    contestType: 'candidate',
    votesAllowed: 3,
    ballots: 0,
    undervotes: 0,
    overvotes: 0,
    tallies: {
      elephant: {
        id: 'elephant',
        name: 'Elephant',
        tally: 0,
      },
      kangaroo: {
        id: 'kangaroo',
        name: 'Kangaroo',
        tally: 0,
      },
      lion: {
        id: 'lion',
        name: 'Lion',
        tally: 0,
      },
      zebra: {
        id: 'zebra',
        name: 'Zebra',
        tally: 0,
      },
    },
  });
});

test('buildElectionResultsFixture', () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();

  const ballotCount = 10;
  const cardCounts: Tabulation.CardCounts = {
    bmd: [5],
    hmpb: [5],
  };
  const contestResultsSummaries: ContestResultsSummaries = {
    'zoo-council-mammal': {
      type: 'candidate',
      ballots: 10,
      overvotes: 1,
      undervotes: 0,
      officialOptionTallies: {
        elephant: 2,
        kangaroo: 3,
        lion: 4,
      },
    },
    'aquarium-council-fish': {
      type: 'candidate',
      ballots: 10,
      writeInOptionTallies: {
        somebody: {
          name: 'Somebody',
          tally: 10,
        },
      },
    },
    fishing: {
      type: 'yesno',
      ballots: 10,
      yesTally: 4,
      noTally: 6,
    },
    'new-zoo-pick': {
      type: 'yesno',
      ballots: 0,
      overvotes: 10,
    },
  };

  // test entirety of one fixture to verify completeness
  const electionResultsFixtureWithoutGenericWriteIn =
    buildElectionResultsFixture({
      election,
      cardCounts,
      contestResultsSummaries,
      includeGenericWriteIn: false,
    });
  expect(electionResultsFixtureWithoutGenericWriteIn).toEqual({
    cardCounts,
    contestResults: {
      'aquarium-council-fish': {
        ballots: 10,
        contestId: 'aquarium-council-fish',
        contestType: 'candidate',
        overvotes: 0,
        tallies: {
          'manta-ray': {
            id: 'manta-ray',
            name: 'Manta Ray',
            tally: 0,
          },
          pufferfish: {
            id: 'pufferfish',
            name: 'Pufferfish',
            tally: 0,
          },
          rockfish: {
            id: 'rockfish',
            name: 'Rockfish',
            tally: 0,
          },
          somebody: {
            id: 'somebody',
            isWriteIn: true,
            name: 'Somebody',
            tally: 10,
          },
          triggerfish: {
            id: 'triggerfish',
            name: 'Triggerfish',
            tally: 0,
          },
        },
        undervotes: 0,
        votesAllowed: 2,
      },
      'best-animal-fish': {
        ballots: 0,
        contestId: 'best-animal-fish',
        contestType: 'candidate',
        overvotes: 0,
        tallies: {
          salmon: {
            id: 'salmon',
            name: 'Salmon',
            tally: 0,
          },
          seahorse: {
            id: 'seahorse',
            name: 'Seahorse',
            tally: 0,
          },
        },
        undervotes: 0,
        votesAllowed: 1,
      },
      'best-animal-mammal': {
        ballots: 0,
        contestId: 'best-animal-mammal',
        contestType: 'candidate',
        overvotes: 0,
        tallies: {
          fox: {
            id: 'fox',
            name: 'Fox',
            tally: 0,
          },
          horse: {
            id: 'horse',
            name: 'Horse',
            tally: 0,
          },
          otter: {
            id: 'otter',
            name: 'Otter',
            tally: 0,
          },
        },
        undervotes: 0,
        votesAllowed: 1,
      },
      fishing: {
        ballots: 10,
        contestId: 'fishing',
        contestType: 'yesno',
        tallies: {
          'ban-fishing': 4,
          'allow-fishing': 6,
          'regulate-fishing': 0,
        },
        overvotes: 0,
        undervotes: 0,
      },
      'new-zoo-either': {
        ballots: 0,
        contestId: 'new-zoo-either',
        contestType: 'yesno',
        tallies: {
          'new-zoo-either-approved': 0,
          'new-zoo-neither-approved': 0,
        },
        overvotes: 0,
        undervotes: 0,
      },
      'new-zoo-pick': {
        ballots: 0,
        contestId: 'new-zoo-pick',
        contestType: 'yesno',
        tallies: {
          'new-zoo-safari': 0,
          'new-zoo-traditional': 0,
        },
        overvotes: 10,
        undervotes: 0,
      },
      'zoo-council-mammal': {
        ballots: 10,
        contestId: 'zoo-council-mammal',
        contestType: 'candidate',
        overvotes: 1,
        tallies: {
          elephant: {
            id: 'elephant',
            name: 'Elephant',
            tally: 2,
          },
          kangaroo: {
            id: 'kangaroo',
            name: 'Kangaroo',
            tally: 3,
          },
          lion: {
            id: 'lion',
            name: 'Lion',
            tally: 4,
          },
          zebra: {
            id: 'zebra',
            name: 'Zebra',
            tally: 0,
          },
        },
        undervotes: 0,
        votesAllowed: 3,
      },
    },
  });

  // check that the generic write-in option includes the generic write-in
  const electionResultsFixtureWithGenericWriteIn = buildElectionResultsFixture({
    election,
    cardCounts,
    contestResultsSummaries,
    includeGenericWriteIn: true,
  });
  const zooCouncilMammalWithGenericWriteIn =
    electionResultsFixtureWithGenericWriteIn.contestResults[
      'zoo-council-mammal'
    ] as Tabulation.CandidateContestResults;
  expect(
    zooCouncilMammalWithGenericWriteIn.tallies[Tabulation.GENERIC_WRITE_IN_ID]
  ).toBeDefined();

  // check that manual results fixture matches the regular election fixture
  // minus the metadata
  const manualResultsFixture = buildManualResultsFixture({
    election,
    ballotCount,
    contestResultsSummaries,
  });

  expect(manualResultsFixture.contestResults).toEqual(
    electionResultsFixtureWithoutGenericWriteIn.contestResults
  );
  expect(manualResultsFixture.ballotCount).toEqual(ballotCount);
});

test('getBallotCount', () => {
  expect(
    getBallotCount({
      bmd: [10],
      hmpb: [10, 10],
    })
  ).toEqual(20);
  expect(
    getBallotCount({
      bmd: [10],
      hmpb: [5, 4, 4, 4],
      manual: 7,
    })
  ).toEqual(22);

  // With multi-page BMD ballots (combined into bmd array)
  expect(
    getBallotCount({
      bmd: [15, 8], // 15 sheet-1 ballots (single-page + multi-page page-1), 8 sheet-2
      hmpb: [3],
      manual: 2,
    })
  ).toEqual(20); // 15 BMD sheet-1 + 3 HMPB + 2 manual
});

test('getHmpbBallotCount', () => {
  expect(
    getHmpbBallotCount({
      bmd: [10],
      hmpb: [10, 10],
    })
  ).toEqual(10);
  expect(
    getHmpbBallotCount({
      bmd: [10],
      hmpb: [5, 4, 4, 4],
      manual: 7,
    })
  ).toEqual(5);
});

test('getBmdBallotCount', () => {
  // Empty BMD array
  expect(
    getBmdBallotCount({
      bmd: [],
      hmpb: [10, 10],
    })
  ).toEqual(0);

  // Single-page BMD ballots (count at index 0)
  expect(
    getBmdBallotCount({
      bmd: [10],
      hmpb: [10, 10],
    })
  ).toEqual(10);

  // Multi-page BMD ballots
  expect(
    getBmdBallotCount({
      bmd: [15, 12],
      hmpb: [10, 10],
    })
  ).toEqual(15);

  // BMD with gaps in sheet array
  expect(
    getBmdBallotCount({
      bmd: [8, undefined, 3] as Array<number | undefined>,
      hmpb: [10],
    })
  ).toEqual(8);
});

test('getScannedBallotCount', () => {
  expect(
    getScannedBallotCount({
      bmd: [10],
      hmpb: [10, 10],
    })
  ).toEqual(20);
  expect(
    getScannedBallotCount({
      bmd: [10],
      hmpb: [5, 4, 4, 4],
      manual: 7,
    })
  ).toEqual(15);

  // With multi-page BMD ballots (combined into bmd array)
  expect(
    getScannedBallotCount({
      bmd: [15, 8], // 15 sheet-1 ballots, 8 sheet-2
      hmpb: [3],
      manual: 2,
    })
  ).toEqual(18); // 15 BMD sheet-1 + 3 HMPB (manual not included)
});

test('getScannedBallotCountForSheet', () => {
  expect(
    getScannedBallotCountForSheet(
      {
        bmd: [3],
        hmpb: [10, 5, 2],
        manual: 7,
      },
      0
    )
  ).toEqual(13);
  expect(
    getScannedBallotCountForSheet(
      {
        bmd: [3],
        hmpb: [10, 5, 2],
        manual: 7,
      },
      1
    )
  ).toEqual(5);
  expect(
    getScannedBallotCountForSheet(
      {
        bmd: [3],
        hmpb: [10, 5, 2],
        manual: 7,
      },
      2
    )
  ).toEqual(2);
  expect(
    getScannedBallotCountForSheet(
      {
        bmd: [],
        hmpb: [3],
      },
      0
    )
  ).toEqual(3);

  // With multi-page BMD ballots (combined into bmd array)
  expect(
    getScannedBallotCountForSheet(
      {
        bmd: [13, 8], // 13 sheet-1 (3 single-page + 10 multi-page), 8 sheet-2
        hmpb: [5, 4],
        manual: 7,
      },
      0
    )
  ).toEqual(18); // 13 BMD sheet-1 + 5 HMPB sheet-1
  expect(
    getScannedBallotCountForSheet(
      {
        bmd: [13, 8],
        hmpb: [5, 4],
        manual: 7,
      },
      1
    )
  ).toEqual(12); // 8 BMD sheet-2 + 4 HMPB sheet-2
});

test('getBallotStyleIdPartyIdLookup', () => {
  const baseElection = electionTwoPartyPrimaryFixtures.readElection();
  const election: Election = {
    ...baseElection,
    ballotStyles: [
      ...baseElection.ballotStyles,
      {
        ...baseElection.ballotStyles[0]!,
        groupId: '1-NP',
        id: '1-NP_en',
        partyId: undefined,
      },
    ],
    primaryType: 'closed',
  };

  expect(getBallotStyleIdPartyIdLookup(election)).toEqual({
    '1M': '0',
    '2F': '1',
    '1-NP': Tabulation.NO_PARTY_ID,
  });

  expect(
    getBallotStyleIdPartyIdLookup(
      electionFamousNames2021Fixtures.readElection()
    )
  ).toEqual({});
});

test('mapping from group keys to and from group specifiers', () => {
  function maintainsGroupSpecifier(groupSpecifier: Tabulation.GroupSpecifier) {
    const groupBy: Tabulation.GroupBy = {
      groupByBallotStyle: groupSpecifier.ballotStyleGroupId !== undefined,
      groupByBatch: groupSpecifier.batchId !== undefined,
      groupByBatchDate: groupSpecifier.batchDate !== undefined,
      groupByParty: groupSpecifier.partyId !== undefined,
      groupByPollingPlace: groupSpecifier.pollingPlaceId !== undefined,
      groupByPrecinct: groupSpecifier.precinctId !== undefined,
      groupByScanner: groupSpecifier.scannerId !== undefined,
      groupByVotingMethod: groupSpecifier.votingMethod !== undefined,
      groupByReportingStatus: groupSpecifier.reportingStatus !== undefined,
    };
    expect(
      getGroupSpecifierFromGroupKey(getGroupKey(groupSpecifier, groupBy))
    ).toEqual(groupSpecifier);
  }

  // no attributes
  maintainsGroupSpecifier({});

  // simple group specifiers, one attribute
  maintainsGroupSpecifier({ ballotStyleGroupId: '1M' });
  maintainsGroupSpecifier({ batchId: 'batch-1' });
  maintainsGroupSpecifier({ partyId: '0' });
  maintainsGroupSpecifier({ precinctId: 'precinct-1' });
  maintainsGroupSpecifier({ scannerId: 'scanner-1' });
  maintainsGroupSpecifier({ votingMethod: 'absentee' });
  maintainsGroupSpecifier({ batchDate: '2024-11-05' });
  maintainsGroupSpecifier({ pollingPlaceId: 'polling-place-1' });
  maintainsGroupSpecifier({ reportingStatus: 'notCounted' });

  // composite group specifiers, multiple attributes
  maintainsGroupSpecifier({
    ballotStyleGroupId: '1M',
    partyId: '0',
    votingMethod: 'absentee',
  });

  maintainsGroupSpecifier({
    batchId: 'batch-1',
    scannerId: 'scanner-1',
    precinctId: 'precinct-1',
  });

  maintainsGroupSpecifier({
    precinctId: 'precinct-1',
    reportingStatus: 'counted',
  });

  // with characters that need JSON escaping
  expect(
    getGroupKey(
      {
        ballotStyleGroupId: '"\\1M',
        batchId: 'batch-1',
      },
      { groupByBatch: true, groupByBallotStyle: true }
    )
  ).toEqual('{"ballotStyleGroupId":"\\"\\\\1M","batchId":"batch-1"}');

  maintainsGroupSpecifier({
    ballotStyleGroupId: '"\\1M',
    batchId: 'batch-1',
  });

  expect(
    getGroupKey({ partyId: Tabulation.NO_PARTY_ID }, { groupByParty: true })
  ).toEqual('{"partyId":{"noParty":true}}');
  expect(
    getGroupKey(
      { precinctId: 'precinct-1' },
      { groupByParty: true, groupByPrecinct: true }
    )
  ).toEqual('{"precinctId":"precinct-1"}');
});

type ObjectWithGroupSpecifier = {
  something: 'something';
} & Tabulation.GroupSpecifier;

test('extractGroupSpecifier', () => {
  expect(
    extractGroupSpecifier(
      typedAs<ObjectWithGroupSpecifier>({
        something: 'something',
        ballotStyleGroupId: '1M',
        partyId: '0',
        votingMethod: 'absentee',
      })
    )
  ).toEqual({
    ballotStyleGroupId: '1M',
    partyId: '0',
    votingMethod: 'absentee',
  });

  expect(
    extractGroupSpecifier(
      typedAs<ObjectWithGroupSpecifier>({
        something: 'something',
        batchId: 'batch-1',
        scannerId: 'scanner-1',
        precinctId: 'precinct-1',
      })
    )
  ).toEqual({
    batchId: 'batch-1',
    scannerId: 'scanner-1',
    precinctId: 'precinct-1',
  });
});

describe('tabulateCastVoteRecords', () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();
  let cvrs: Tabulation.CastVoteRecord[] = [];
  beforeAll(async () => {
    cvrs = await readCastVoteRecordExport(
      electionTwoPartyPrimaryFixtures.castVoteRecordExport.asDirectoryPath()
    );
  });

  test('without grouping', async () => {
    // empty election
    const emptyResults = await tabulateCastVoteRecords({ cvrs: [], election });
    expect(Object.values(emptyResults)).toHaveLength(1);
    expect(emptyResults[GROUP_KEY]).toEqual(getEmptyElectionResults(election));

    const someMetadata = {
      ballotStyleGroupId: '1M' as BallotStyleGroupId,
      precinctId: 'precinct-1',
      votingMethod: BallotType.Precinct,
      batchId: 'batch-1',
      scannerId: 'scanner-1',
    } as const;

    const electionResult = (
      await tabulateCastVoteRecords({
        cvrs: [
          {
            card: { type: 'bmd' },
            votes: {
              'best-animal-mammal': ['fox'],
              'zoo-council-mammal': ['elephant', 'lion', 'write-in-0'],
              'new-zoo-either': ['new-zoo-either-approved'],
              'new-zoo-pick': ['new-zoo-traditional'],
              fishing: ['ban-fishing'],
            },
            ...someMetadata,
          },
          {
            card: { type: 'hmpb', sheetNumber: 1 },
            votes: {
              'best-animal-mammal': ['fox', 'horse'],
              'zoo-council-mammal': ['elephant', 'lion', 'zebra', 'kangaroo'],
              'new-zoo-either': [
                'new-zoo-either-approved',
                'new-zoo-neither-approved',
              ],
              'new-zoo-pick': ['new-zoo-safari', 'new-zoo-traditional'],
              fishing: ['ban-fishing', 'allow-fishing'],
            },
            ...someMetadata,
          },
          {
            card: { type: 'hmpb', sheetNumber: 1 },
            votes: {
              'best-animal-fish': ['seahorse'],
              'aquarium-council-fish': ['manta-ray', 'pufferfish'],
              'new-zoo-either': ['new-zoo-neither-approved'],
              'new-zoo-pick': ['new-zoo-safari'],
              fishing: ['ban-fishing'],
            },
            ...someMetadata,
          },
          {
            card: { type: 'bmd' },
            votes: {
              'best-animal-fish': [],
              'aquarium-council-fish': ['manta-ray'],
              'new-zoo-either': [],
              'new-zoo-pick': [],
              fishing: [],
            },
            ...someMetadata,
          },
        ],
        election,
      })
    )[GROUP_KEY];

    assert(electionResult);
    expect(electionResult).toEqual(
      buildElectionResultsFixture({
        election,
        includeGenericWriteIn: true,
        cardCounts: {
          bmd: [2],
          hmpb: [2],
        },
        contestResultsSummaries: {
          'best-animal-mammal': {
            type: 'candidate',
            ballots: 2,
            overvotes: 1,
            officialOptionTallies: {
              fox: 1,
              horse: 0,
              otter: 0,
            },
          },
          'best-animal-fish': {
            type: 'candidate',
            ballots: 2,
            undervotes: 1,
            officialOptionTallies: {
              salmon: 0,
              seahorse: 1,
            },
          },
          'zoo-council-mammal': {
            type: 'candidate',
            ballots: 2,
            overvotes: 3,
            officialOptionTallies: {
              lion: 1,
              elephant: 1,
              'write-in': 1,
            },
          },
          'aquarium-council-fish': {
            type: 'candidate',
            ballots: 2,
            undervotes: 1,
            officialOptionTallies: {
              pufferfish: 1,
              'manta-ray': 2,
            },
          },
          'new-zoo-either': {
            type: 'yesno',
            ballots: 4,
            undervotes: 1,
            overvotes: 1,
            yesTally: 1,
            noTally: 1,
          },
          'new-zoo-pick': {
            type: 'yesno',
            ballots: 4,
            undervotes: 1,
            overvotes: 1,
            yesTally: 1,
            noTally: 1,
          },
          fishing: {
            type: 'yesno',
            ballots: 4,
            undervotes: 1,
            overvotes: 1,
            yesTally: 2,
          },
        },
      })
    );
  });

  test('multi-page BMD ballots with sheet accounting', async () => {
    // This test verifies that multi-page BMD ballots are correctly tabulated
    // with proper sheet accounting, similar to HMPB ballots.
    //
    // Scenario: A ballot has 2 pages
    // - Page 1: contests best-animal-mammal, zoo-council-mammal
    // - Page 2: contests best-animal-fish, aquarium-council-fish
    //
    // Only Page 1 is scanned, so only Page 1 contests should be counted.
    // Page 2 contests should have 0 ballots cast.

    const someMetadata = {
      ballotStyleGroupId: '1M' as BallotStyleGroupId,
      precinctId: 'precinct-1',
      votingMethod: BallotType.Precinct,
      batchId: 'batch-1',
      scannerId: 'scanner-1',
    } as const;

    // Multi-page BMD ballot page 1 with votes
    const multiPageCvr1Page1: Tabulation.CastVoteRecord = {
      card: { type: 'bmd', sheetNumber: 1 },
      votes: {
        'best-animal-mammal': ['fox'],
        'zoo-council-mammal': ['elephant', 'lion'],
      },
      ...someMetadata,
    };

    // Multi-page BMD ballot page 2 with votes
    const multiPageCvr1Page2: Tabulation.CastVoteRecord = {
      card: { type: 'bmd', sheetNumber: 2 },
      votes: {
        'best-animal-fish': ['seahorse'],
        'aquarium-council-fish': ['manta-ray'],
      },
      ...someMetadata,
    };

    // Single-page BMD ballot (all contests on one page)
    const singlePageCvr: Tabulation.CastVoteRecord = {
      card: { type: 'bmd' },
      votes: {
        'best-animal-mammal': ['horse'],
        'zoo-council-mammal': ['zebra'],
        'best-animal-fish': ['salmon'],
        'aquarium-council-fish': ['pufferfish'],
      },
      ...someMetadata,
    };

    // Scenario 1: Only page 1 of multi-page ballot scanned (plus a single-page ballot)
    const resultsOnlyPage1 = (
      await tabulateCastVoteRecords({
        cvrs: [multiPageCvr1Page1, singlePageCvr],
        election,
      })
    )[GROUP_KEY];

    assert(resultsOnlyPage1);
    // Card counts: 1 single-page BMD + 1 multi-page BMD page-1 = 2 at index 0
    expect(resultsOnlyPage1.cardCounts).toEqual({
      bmd: [2],
      hmpb: [],
    });
    // Ballot count should be 2 (based on sheet-1 count)
    expect(getBallotCount(resultsOnlyPage1.cardCounts)).toEqual(2);

    // Contest results:
    // - best-animal-mammal: 2 ballots (single + multi-page page 1)
    // - zoo-council-mammal: 2 ballots (single + multi-page page 1)
    // - best-animal-fish: 1 ballot (only single-page)
    // - aquarium-council-fish: 1 ballot (only single-page)
    expect(
      resultsOnlyPage1.contestResults['best-animal-mammal']?.ballots
    ).toEqual(2);
    expect(
      resultsOnlyPage1.contestResults['zoo-council-mammal']?.ballots
    ).toEqual(2);
    expect(
      resultsOnlyPage1.contestResults['best-animal-fish']?.ballots
    ).toEqual(1);
    expect(
      resultsOnlyPage1.contestResults['aquarium-council-fish']?.ballots
    ).toEqual(1);

    // Scenario 2: Both pages of multi-page ballot scanned (plus single-page)
    const resultsBothPages = (
      await tabulateCastVoteRecords({
        cvrs: [multiPageCvr1Page1, multiPageCvr1Page2, singlePageCvr],
        election,
      })
    )[GROUP_KEY];

    assert(resultsBothPages);
    // Card counts: 1 single-page + 1 multi-page page-1 = 2 at index 0, 1 multi-page page-2 at index 1
    expect(resultsBothPages.cardCounts).toEqual({
      bmd: [2, 1],
      hmpb: [],
    });
    // Ballot count should still be 2 (based on sheet-1 count)
    expect(getBallotCount(resultsBothPages.cardCounts)).toEqual(2);

    // Contest results:
    // - All contests now have 2 ballots each
    expect(
      resultsBothPages.contestResults['best-animal-mammal']?.ballots
    ).toEqual(2);
    expect(
      resultsBothPages.contestResults['zoo-council-mammal']?.ballots
    ).toEqual(2);
    expect(
      resultsBothPages.contestResults['best-animal-fish']?.ballots
    ).toEqual(2);
    expect(
      resultsBothPages.contestResults['aquarium-council-fish']?.ballots
    ).toEqual(2);
  });

  test('by ballot style or party', async () => {
    const resultsByBallotStyle = await tabulateCastVoteRecords({
      cvrs,
      election,
      groupBy: {
        groupByBallotStyle: true,
      },
    });

    // should be two result groups of equal size, one for each ballot style'
    expect(Object.keys(resultsByBallotStyle)).toMatchObject(
      expect.arrayContaining([
        '{"ballotStyleGroupId":"1M"}',
        '{"ballotStyleGroupId":"2F"}',
      ])
    );
    expect(
      Object.values(resultsByBallotStyle).map((results) =>
        getBallotCount(results.cardCounts)
      )
    ).toEqual([56, 56]);

    const resultsByParty = await tabulateCastVoteRecords({
      cvrs,
      election,
      groupBy: {
        groupByParty: true,
      },
    });

    // should be two result groups of equal size, one for each party
    expect(Object.keys(resultsByParty)).toMatchObject(
      expect.arrayContaining(['{"partyId":"0"}', '{"partyId":"1"}'])
    );
    expect(
      Object.values(resultsByParty).map((results) =>
        getBallotCount(results.cardCounts)
      )
    ).toEqual([56, 56]);

    // for the current election, results by party and ballot style should be identical
    // save for the identifiers
    expect(
      resultsByBallotStyle['{"ballotStyleGroupId":"1M"}']?.contestResults
    ).toEqual(resultsByParty['{"partyId":"0"}']?.contestResults);
    expect(
      resultsByBallotStyle['{"ballotStyleGroupId":"2F"}']?.contestResults
    ).toEqual(resultsByParty['{"partyId":"1"}']?.contestResults);
  });

  test('by batch and scanner', async () => {
    // dataset only has one batch and one scanner, so the grouping is trivial
    const resultsByBatchAndScanner = await tabulateCastVoteRecords({
      cvrs,
      election,
      groupBy: {
        groupByBatch: true,
        groupByScanner: true,
      },
    });
    expect(Object.values(resultsByBatchAndScanner)).toHaveLength(1);
    const results =
      resultsByBatchAndScanner[
        `{"batchId":"9af15b336e","scannerId":"${DEV_MACHINE_ID}"}`
      ]!;

    // use ungrouped results, verified in previous test, to compare against for grouped results
    expect(results).toMatchObject(
      (await tabulateCastVoteRecords({ cvrs, election }))[GROUP_KEY]!
    );
  });

  test('by polling place', async () => {
    const cvrsWithPollingPlaces = cvrs.map((cvr, index) => ({
      ...cvr,
      pollingPlaceId: index % 3 === 0 ? 'polling-place-a' : 'polling-place-b',
    }));
    const resultsByPollingPlace = await tabulateCastVoteRecords({
      cvrs: cvrsWithPollingPlaces,
      election,
      groupBy: { groupByPollingPlace: true },
    });
    expect(Object.keys(resultsByPollingPlace)).toEqual([
      '{"pollingPlaceId":"polling-place-a"}',
      '{"pollingPlaceId":"polling-place-b"}',
    ]);

    const firstPollingPlaceCastVoteRecords = cvrsWithPollingPlaces.filter(
      (cvr) => cvr.pollingPlaceId === 'polling-place-a'
    );
    expect(
      resultsByPollingPlace['{"pollingPlaceId":"polling-place-a"}']
    ).toEqual(
      (
        await tabulateCastVoteRecords({
          cvrs: firstPollingPlaceCastVoteRecords,
          election,
        })
      )[GROUP_KEY]
    );
  });

  test('by voting method and precinct', async () => {
    const resultsByMethodAndPrecinct = await tabulateCastVoteRecords({
      cvrs,
      election,
      groupBy: {
        groupByVotingMethod: true,
        groupByPrecinct: true,
      },
    });

    // should have 2 x 2 = 4 even result groups
    expect(
      Object.values(resultsByMethodAndPrecinct).map((results) =>
        getBallotCount(results.cardCounts)
      )
    ).toEqual([28, 28, 28, 28]);

    expect(Object.keys(resultsByMethodAndPrecinct)).toMatchObject(
      expect.arrayContaining([
        '{"precinctId":"precinct-1","votingMethod":"precinct"}',
        '{"precinctId":"precinct-1","votingMethod":"absentee"}',
        '{"precinctId":"precinct-2","votingMethod":"precinct"}',
        '{"precinctId":"precinct-2","votingMethod":"absentee"}',
      ])
    );

    // all results should be identical
    const resultsAsArray = Object.values(resultsByMethodAndPrecinct);
    const firstResult = resultsAsArray[0]!;
    for (let i = 1; i < 3; i += 1) {
      const otherResult = resultsAsArray[i]!;
      expect(firstResult.contestResults).toEqual(otherResult.contestResults);
      expect(firstResult.cardCounts).toEqual(otherResult.cardCounts);
    }

    // sanity check actual results
    expect(firstResult).toMatchObject(
      buildElectionResultsFixture({
        election,
        includeGenericWriteIn: true,
        cardCounts: {
          bmd: [28],
          hmpb: [],
        },
        contestResultsSummaries: {
          'best-animal-mammal': {
            type: 'candidate',
            ballots: 14,
            overvotes: 2,
            undervotes: 1,
            officialOptionTallies: {
              fox: 9,
              horse: 1,
              otter: 1,
            },
          },
          'best-animal-fish': {
            type: 'candidate',
            ballots: 14,
            overvotes: 1,
            undervotes: 1,
            officialOptionTallies: {
              salmon: 11,
              seahorse: 1,
            },
          },
          'zoo-council-mammal': {
            type: 'candidate',
            ballots: 14,
            overvotes: 3,
            undervotes: 6,
            officialOptionTallies: {
              lion: 7,
              elephant: 6,
              kangaroo: 6,
              zebra: 8,
              'write-in': 6,
            },
          },
          'aquarium-council-fish': {
            type: 'candidate',
            ballots: 14,
            overvotes: 4,
            undervotes: 3,
            officialOptionTallies: {
              pufferfish: 4,
              'manta-ray': 5,
              rockfish: 4,
              triggerfish: 4,
              'write-in': 4,
            },
          },
          'new-zoo-either': {
            type: 'yesno',
            ballots: 28,
            undervotes: 22,
            overvotes: 2,
            yesTally: 2,
            noTally: 2,
          },
          'new-zoo-pick': {
            type: 'yesno',
            ballots: 28,
            undervotes: 22,
            overvotes: 2,
            yesTally: 2,
            noTally: 2,
          },
          fishing: {
            type: 'yesno',
            ballots: 28,
            undervotes: 20,
            overvotes: 2,
            yesTally: 2,
            noTally: 2,
            optionTallies: {
              'regulate-fishing': 2,
            },
          },
        },
      })
    );
  });

  test('with expected groups', async () => {
    const precinctCvr = cvrs.find(
      (cvr) =>
        cvr.precinctId === 'precinct-1' && cvr.votingMethod === 'precinct'
    )!;
    const resultsByMethodAndPrecinct = await tabulateCastVoteRecords({
      cvrs: [precinctCvr, { ...precinctCvr, votingMethod: 'early_voting' }],
      election,
      groupBy: {
        groupByVotingMethod: true,
        groupByPrecinct: true,
      },
      expectedGroups: [
        {
          votingMethod: 'absentee',
          precinctId: 'precinct-1',
        },
        {
          votingMethod: 'absentee',
          precinctId: 'precinct-2',
        },
        {
          votingMethod: 'precinct',
          precinctId: 'precinct-1',
        },
        {
          votingMethod: 'precinct',
          precinctId: 'precinct-2',
        },
      ],
    });

    // should have 2 x 2 = 4 even result groups based on expected groups even though there's no CVRs,
    // plus the group of the CVR that falls outside the expected groups
    expect(
      Object.values(resultsByMethodAndPrecinct).map((results) =>
        getBallotCount(results.cardCounts)
      )
    ).toEqual([0, 0, 1, 0, 1]);

    // keys should be ordered as the groups were passed in, followed by any others
    expect(Object.keys(resultsByMethodAndPrecinct)).toEqual([
      '{"precinctId":"precinct-1","votingMethod":"absentee"}',
      '{"precinctId":"precinct-2","votingMethod":"absentee"}',
      '{"precinctId":"precinct-1","votingMethod":"precinct"}',
      '{"precinctId":"precinct-2","votingMethod":"precinct"}',
      '{"precinctId":"precinct-1","votingMethod":"early_voting"}',
    ]);
  });
});

test('tabulateCastVoteRecords with a straight-party contest', async () => {
  const election = electionStraightPartyFixtures.readElection();
  const metadata = {
    ballotStyleGroupId: '12' as BallotStyleGroupId,
    precinctId: '23',
    votingMethod: BallotType.Precinct,
    batchId: 'batch-1',
    scannerId: 'scanner-1',
  } as const;

  const allVotes: Tabulation.Votes[] = [
    { 'straight-party-ticket': ['0'], president: [] },
    { 'straight-party-ticket': ['0'], president: [] },
    { 'straight-party-ticket': ['1'], president: [] },
    { 'straight-party-ticket': [] }, // undervote
    { 'straight-party-ticket': ['0', '1'] }, // overvote
  ];
  const results = await tabulateCastVoteRecords({
    election,
    cvrs: allVotes.map((votes) => ({
      card: { type: 'bmd' },
      votes,
      ...metadata,
    })),
  });
  const result = assertDefined(results[GROUP_KEY]);

  // The straight-party contest itself is tallied as a vote-for-1 contest.
  expect(
    result.contestResults['straight-party-ticket']
  ).toEqual<Tabulation.StraightPartyContestResults>({
    contestId: 'straight-party-ticket',
    contestType: 'straight-party',
    ballots: 5,
    overvotes: 1,
    undervotes: 1,
    tallies: {
      '0': 2,
      '1': 1,
      '2': 0,
      '3': 0,
      '4': 0,
      '5': 0,
      '6': 0,
      '7': 0,
      '8': 0,
    },
  });

  // Basic test for derived votes. The derivation rules are covered in detail in
  // straight_party.test.ts.
  const { president } = result.contestResults;
  assert(president?.contestType === 'candidate');
  expect(president.tallies['barchi-hallaren']?.tally).toEqual(2);
  expect(president.tallies['cramer-vuocolo']?.tally).toEqual(1);
});

describe('combined ballot primaries', () => {
  const combinedBallotPrimaryElection = readElectionCombinedBallotPrimary();

  const baseCvrMetadata = {
    card: { type: 'bmd' },
    ballotStyleGroupId: 'ballot-style-1' as BallotStyleGroupId,
    precinctId: 'precinct-1',
    votingMethod: BallotType.Precinct,
    batchId: 'batch-1',
    scannerId: 'scanner-1',
  } as const;

  test('single-party ballot tallies partisan + nonpartisan contests normally', async () => {
    const results = (
      await tabulateCastVoteRecords({
        election: combinedBallotPrimaryElection,
        cvrs: [
          {
            ...baseCvrMetadata,
            votes: {
              'governor-democratic': ['alice-jones'],
              'ballot-measure-1': ['ballot-measure-1-yes'],
            },
          },
        ],
      })
    )[GROUP_KEY];
    assert(results);

    expect(results.contestResults['governor-democratic']).toMatchObject({
      ballots: 1,
      tallies: expect.objectContaining({
        'alice-jones': expect.objectContaining({ tally: 1 }),
      }),
    });
    expect(results.contestResults['ballot-measure-1']).toMatchObject({
      ballots: 1,
      tallies: expect.objectContaining({
        'ballot-measure-1-yes': 1,
        'ballot-measure-1-no': 0,
      }),
    });
  });

  test('groupByParty groups CVRs with undefined partyId together (combined ballot primaries)', async () => {
    const democraticPartyId = combinedBallotPrimaryElection.parties.find(
      (p) => p.name === 'Democratic'
    )!.id;
    const republicanPartyId = combinedBallotPrimaryElection.parties.find(
      (p) => p.name === 'Republican'
    )!.id;

    const groupedResults = await tabulateCastVoteRecords({
      election: combinedBallotPrimaryElection,
      groupBy: { groupByParty: true },
      cvrs: [
        {
          ...baseCvrMetadata,
          partyId: democraticPartyId,
          votes: { 'governor-democratic': ['alice-jones'] },
        },
        {
          ...baseCvrMetadata,
          partyId: republicanPartyId,
          votes: { 'governor-republican': ['dave-wilson'] },
        },
        // Crossover voted ballot — no inferred party
        {
          ...baseCvrMetadata,
          partyId: undefined,
          votes: {
            'governor-democratic': ['alice-jones'],
            'governor-republican': ['dave-wilson'],
            'ballot-measure-1': ['ballot-measure-1-yes'],
          },
        },
        // Nonpartisan voted ballot — no inferred party
        {
          ...baseCvrMetadata,
          partyId: undefined,
          votes: {
            'ballot-measure-1': ['ballot-measure-1-yes'],
          },
        },
      ],
    });

    expect(Object.keys(groupedResults).sort()).toEqual([
      `{"partyId":"${democraticPartyId}"}`,
      `{"partyId":"${republicanPartyId}"}`,
      '{}',
    ]);
    expect(
      groupedResults[`{"partyId":"${democraticPartyId}"}`]?.contestResults[
        'governor-democratic'
      ]
    ).toMatchObject({ ballots: 1 });
    expect(
      groupedResults[`{"partyId":"${republicanPartyId}"}`]?.contestResults[
        'governor-republican'
      ]
    ).toMatchObject({ ballots: 1 });
    // The two CVRs with undefined partyId share the root group; their
    // partisan votes are voided (crossover) or empty, but the nonpartisan
    // ballot-measure-1 vote from the crossover ballot still tallies.
    expect(getBallotCount(groupedResults[GROUP_KEY]!.cardCounts)).toEqual(2);
    expect(
      groupedResults[GROUP_KEY]?.contestResults['ballot-measure-1']
    ).toMatchObject({
      ballots: 2,
      tallies: expect.objectContaining({ 'ballot-measure-1-yes': 2 }),
    });
  });

  test('crossover voting — partisan contests skipped, nonpartisan tallied', async () => {
    const results = (
      await tabulateCastVoteRecords({
        election: combinedBallotPrimaryElection,
        cvrs: [
          {
            ...baseCvrMetadata,
            votes: {
              'governor-democratic': ['alice-jones'],
              'governor-republican': ['dave-wilson'],
              'ballot-measure-1': ['ballot-measure-1-yes'],
            },
          },
        ],
      })
    )[GROUP_KEY];
    assert(results);

    expect(results.contestResults['governor-democratic']).toMatchObject({
      ballots: 0,
      tallies: expect.objectContaining({
        'alice-jones': expect.objectContaining({ tally: 0 }),
      }),
    });
    expect(results.contestResults['governor-republican']).toMatchObject({
      ballots: 0,
      tallies: expect.objectContaining({
        'dave-wilson': expect.objectContaining({ tally: 0 }),
      }),
    });
    expect(results.contestResults['ballot-measure-1']).toMatchObject({
      ballots: 1,
      tallies: expect.objectContaining({
        'ballot-measure-1-yes': 1,
        'ballot-measure-1-no': 0,
      }),
    });
    expect(getBallotCount(results.cardCounts)).toEqual(1);

    // No partisan contest in the election should be counted on a
    // crossover ballot.
    for (const contest of partisanContests(combinedBallotPrimaryElection)) {
      expect(results.contestResults[contest.id]?.ballots).toEqual(0);
    }
  });

  test("combined ballot primary ballots omit other parties' contests rather than counting undervotes", async () => {
    const results = (
      await tabulateCastVoteRecords({
        election: combinedBallotPrimaryElection,
        cvrs: [
          // Dem ballot
          {
            ...baseCvrMetadata,
            votes: {
              'governor-democratic': ['alice-jones'],
              'governor-republican': [],
              'governor-libertarian': [],
              'secretary-of-state-democratic': [],
              'ballot-measure-1': ['ballot-measure-1-yes'],
            },
          },
          // Rep ballot
          {
            ...baseCvrMetadata,
            votes: {
              'governor-democratic': [],
              'governor-republican': ['dave-wilson'],
              'governor-libertarian': [],
              'secretary-of-state-democratic': [],
              'ballot-measure-1': ['ballot-measure-1-yes'],
            },
          },
          // Crossover ballot
          {
            ...baseCvrMetadata,
            votes: {
              'governor-democratic': ['alice-jones'],
              'governor-republican': ['dave-wilson'],
              'governor-libertarian': [],
              'secretary-of-state-democratic': [],
              'ballot-measure-1': ['ballot-measure-1-yes'],
            },
          },
        ],
      })
    )[GROUP_KEY];
    assert(results);

    // Each single-party contest counts only the ballots for that party
    expect(results.contestResults['governor-democratic']).toMatchObject({
      ballots: 1,
      undervotes: 0,
    });
    expect(results.contestResults['governor-republican']).toMatchObject({
      ballots: 1,
      undervotes: 0,
    });
    expect(results.contestResults['governor-libertarian']).toMatchObject({
      ballots: 0,
      undervotes: 0,
    });
    expect(
      results.contestResults['secretary-of-state-democratic']
    ).toMatchObject({
      ballots: 1,
      undervotes: 1,
    });

    // The nonpartisan contest counts all ballots
    expect(results.contestResults['ballot-measure-1']).toMatchObject({
      ballots: 3,
      tallies: expect.objectContaining({ 'ballot-measure-1-yes': 3 }),
    });
  });
});

test('getOfficialCandidateNameLookup', () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();
  const nameLookup = getOfficialCandidateNameLookup(election);

  expect(nameLookup.get('zoo-council-mammal', 'lion')).toEqual('Lion');

  expect(() => {
    nameLookup.get('zoo-council-mammal', 'jonathan');
  }).toThrowError();
});

test('combineManualElectionResults', () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();

  const manualResults1 = buildManualResultsFixture({
    election,
    ballotCount: 10,
    contestResultsSummaries: {
      fishing: {
        type: 'yesno',
        ballots: 10,
        overvotes: 3,
        undervotes: 2,
        yesTally: 5,
        noTally: 0,
      },
      'zoo-council-mammal': {
        type: 'candidate',
        ballots: 10,
        overvotes: 3,
        undervotes: 2,
        officialOptionTallies: {
          zebra: 8,
          lion: 6,
          kangaroo: 7,
          elephant: 2,
        },
        writeInOptionTallies: {
          somebody: {
            name: 'Somebody',
            tally: 2,
          },
        },
      },
    },
  });
  const manualResults2 = buildManualResultsFixture({
    election,
    ballotCount: 20,
    contestResultsSummaries: {
      fishing: {
        type: 'yesno',
        ballots: 20,
        overvotes: 7,
        undervotes: 2,
        yesTally: 2,
        noTally: 9,
      },
      'zoo-council-mammal': {
        type: 'candidate',
        ballots: 20,
        overvotes: 9,
        undervotes: 14,
        officialOptionTallies: {
          zebra: 0,
          lion: 12,
          kangaroo: 12,
          elephant: 5,
        },
        writeInOptionTallies: {
          anybody: {
            name: 'Anybody',
            tally: 8,
          },
        },
      },
    },
  });

  const combinedResults = combineManualElectionResults({
    election,
    allManualResults: [manualResults1, manualResults2],
  });

  expect(combinedResults).toEqual(
    buildManualResultsFixture({
      election,
      ballotCount: 30,
      contestResultsSummaries: {
        fishing: {
          type: 'yesno',
          ballots: 30,
          overvotes: 10,
          undervotes: 4,
          yesTally: 7,
          noTally: 9,
        },
        'zoo-council-mammal': {
          type: 'candidate',
          ballots: 30,
          overvotes: 12,
          undervotes: 16,
          officialOptionTallies: {
            zebra: 8,
            lion: 18,
            kangaroo: 19,
            elephant: 7,
          },
          writeInOptionTallies: {
            somebody: {
              name: 'Somebody',
              tally: 2,
            },
            anybody: {
              name: 'Anybody',
              tally: 8,
            },
          },
        },
      },
    })
  );

  // test for combineElectionResults
  expect(
    combineElectionResults({
      election,
      allElectionResults: [
        convertManualElectionResults(manualResults1),
        convertManualElectionResults(manualResults2),
      ],
    })
  ).toEqual(convertManualElectionResults(combinedResults));
});

test('combineManualElectionResults with a straight-party contest', () => {
  const election = electionStraightPartyFixtures.readElection();

  const manualResults1 = buildManualResultsFixture({
    election,
    ballotCount: 10,
    contestResultsSummaries: {
      'straight-party-ticket': {
        type: 'straight-party',
        ballots: 10,
        overvotes: 1,
        undervotes: 2,
        optionTallies: { '0': 4, '1': 3 },
      },
    },
  });
  const manualResults2 = buildManualResultsFixture({
    election,
    ballotCount: 20,
    contestResultsSummaries: {
      'straight-party-ticket': {
        type: 'straight-party',
        ballots: 20,
        overvotes: 2,
        undervotes: 3,
        optionTallies: { '0': 10, '1': 5 },
      },
    },
  });

  const combinedResults = combineManualElectionResults({
    election,
    allManualResults: [manualResults1, manualResults2],
  });

  expect(combinedResults).toEqual(
    buildManualResultsFixture({
      election,
      ballotCount: 30,
      contestResultsSummaries: {
        'straight-party-ticket': {
          type: 'straight-party',
          ballots: 30,
          overvotes: 3,
          undervotes: 5,
          optionTallies: { '0': 14, '1': 8 },
        },
      },
    })
  );

  expect(
    combineElectionResults({
      election,
      allElectionResults: [
        convertManualElectionResults(manualResults1),
        convertManualElectionResults(manualResults2),
      ],
    })
  ).toEqual(convertManualElectionResults(combinedResults));
});

test('combineCardCounts', () => {
  expect(
    combineCardCounts([
      {
        bmd: [3],
        hmpb: [1, undefined as unknown as number, 1, 1],
      },
      {
        bmd: [2],
        hmpb: [2, 2, 2, 2],
        manual: 2,
      },
    ])
  ).toEqual({
    bmd: [5],
    hmpb: [3, 2, 3, 3],
    manual: 2,
  });

  // With multi-page BMD ballots (all combined into bmd array)
  expect(
    combineCardCounts([
      {
        bmd: [8, 4], // sheet-1: 3 single + 5 multi, sheet-2: 4 multi
        hmpb: [1, 1],
      },
      {
        bmd: [5, 2, 1], // sheet-1: 2 single + 3 multi, sheet-2: 2, sheet-3: 1
        hmpb: [2, 2],
        manual: 2,
      },
    ])
  ).toEqual({
    bmd: [13, 6, 1],
    hmpb: [3, 3],
    manual: 2,
  });

  // Combining different array lengths
  expect(
    combineCardCounts([
      {
        bmd: [3],
        hmpb: [1],
      },
      {
        bmd: [7, 4], // 2 single + 5 multi page-1, 4 multi page-2
        hmpb: [2],
      },
    ])
  ).toEqual({
    bmd: [10, 4],
    hmpb: [3],
    manual: 0,
  });
});

test('convertManualElectionResults', () => {
  expect(
    convertManualElectionResults({
      ballotCount: 5,
      contestResults: {},
    })
  ).toEqual<Tabulation.ElectionResults>({
    cardCounts: {
      bmd: [],
      hmpb: [],
      manual: 5,
    },
    contestResults: {},
  });
});

test('mergeManualWriteInTallies', () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();

  expect(
    mergeWriteInTallies(
      buildManualResultsFixture({
        election,
        ballotCount: 7,
        contestResultsSummaries: {
          fishing: {
            type: 'yesno',
            ballots: 7,
            overvotes: 0,
            undervotes: 0,
            yesTally: 7,
            noTally: 0,
          },
          'zoo-council-mammal': {
            type: 'candidate',
            ballots: 7,
            overvotes: 0,
            undervotes: 0,
            officialOptionTallies: {
              zebra: 4,
              lion: 4,
              kangaroo: 4,
              elephant: 4,
            },
            writeInOptionTallies: {
              narwhal: {
                name: 'Narwhal',
                tally: 3,
              },
              unicorn: {
                name: 'Unicorn',
                tally: 2,
              },
            },
          },
        },
      })
    )
  ).toEqual(
    buildManualResultsFixture({
      election,
      ballotCount: 7,
      contestResultsSummaries: {
        fishing: {
          type: 'yesno',
          ballots: 7,
          overvotes: 0,
          undervotes: 0,
          yesTally: 7,
          noTally: 0,
        },
        'zoo-council-mammal': {
          type: 'candidate',
          ballots: 7,
          overvotes: 0,
          undervotes: 0,
          officialOptionTallies: {
            zebra: 4,
            lion: 4,
            kangaroo: 4,
            elephant: 4,
          },
          writeInOptionTallies: {
            [Tabulation.GENERIC_WRITE_IN_ID]: {
              name: Tabulation.GENERIC_WRITE_IN_NAME,
              tally: 5,
            },
          },
        },
      },
    })
  );
});

test('combinedCandidateContestResults - does not alter original tallies', () => {
  const contest = find(
    electionTwoPartyPrimaryFixtures.readElection().contests,
    (c) => c.id === 'zoo-council-mammal'
  ) as CandidateContest;
  const contestResultsA = buildContestResultsFixture({
    contest,
    contestResultsSummary: {
      type: 'candidate',
      ballots: 50,
      writeInOptionTallies: {
        'write-in-1': {
          name: 'Write-In 1',
          tally: 10,
        },
        'write-in-2': {
          name: 'Write-In 2',
          tally: 40,
        },
      },
    },
  }) as Tabulation.CandidateContestResults;

  const contestResultsB = buildContestResultsFixture({
    contest,
    contestResultsSummary: {
      type: 'candidate',
      ballots: 50,
      writeInOptionTallies: {
        'write-in-1': {
          name: 'Write-In 1',
          tally: 20,
        },
        'write-in-3': {
          name: 'Write-In 3',
          tally: 30,
        },
      },
    },
  }) as Tabulation.CandidateContestResults;

  const aString = JSON.stringify(contestResultsA);
  const bString = JSON.stringify(contestResultsB);

  combineCandidateContestResults({
    contest,
    allContestResults: [contestResultsA, contestResultsB],
  });

  expect(JSON.stringify(contestResultsA)).toEqual(aString);
  expect(JSON.stringify(contestResultsB)).toEqual(bString);
});

test('combineCompressedElectionResults', () => {
  const contestResultsSummaries1: ContestResultsSummaries = {
    'zoo-council-mammal': {
      type: 'candidate',
      ballots: 10,
      overvotes: 1,
      undervotes: 0,
      officialOptionTallies: {
        elephant: 2,
        kangaroo: 3,
        lion: 4,
      },
    },
    'aquarium-council-fish': {
      type: 'candidate',
      ballots: 10,
      officialOptionTallies: {
        'write-in': 10,
      },
    },
    fishing: {
      type: 'yesno',
      ballots: 10,
      yesTally: 4,
      noTally: 6,
    },
    'new-zoo-pick': {
      type: 'yesno',
      ballots: 0,
      overvotes: 10,
    },
  };
  const contestResultsSummaries2: ContestResultsSummaries = {
    'zoo-council-mammal': {
      type: 'candidate',
      ballots: 15,
      overvotes: 1,
      undervotes: 4,
      officialOptionTallies: {
        elephant: 3,
        kangaroo: 2,
        lion: 5,
      },
    },
    'aquarium-council-fish': {
      type: 'candidate',
      ballots: 15,
      officialOptionTallies: {
        pufferfish: 5,
        'manta-ray': 5,
        'write-in': 5,
      },
    },
    fishing: {
      type: 'yesno',
      ballots: 15,
      overvotes: 3,
      undervotes: 2,
      yesTally: 6,
      noTally: 4,
    },
    'new-zoo-pick': {
      type: 'yesno',
      ballots: 15,
      overvotes: 3,
      undervotes: 2,
      yesTally: 6,
      noTally: 4,
    },
  };
  const election = electionTwoPartyPrimaryFixtures.readElection();

  const encoded1 = compressAndEncodeTally({
    election,
    results: buildElectionResultsFixture({
      election,
      contestResultsSummaries: contestResultsSummaries1,
      includeGenericWriteIn: true,
      cardCounts: { bmd: [], hmpb: [] },
    }),
    precinctSelection: ALL_PRECINCTS_SELECTION,
    numPages: 1,
  });
  const encoded2 = compressAndEncodeTally({
    election,
    results: buildElectionResultsFixture({
      election,
      contestResultsSummaries: contestResultsSummaries2,
      includeGenericWriteIn: true,
      cardCounts: { bmd: [], hmpb: [] },
    }),
    precinctSelection: ALL_PRECINCTS_SELECTION,
    numPages: 1,
  });
  const combined = combineAndDecodeCompressedElectionResults({
    election,
    encodedCompressedTallies: [
      {
        encodedTally: assertDefined(encoded1[0]),
        precinctSelection: ALL_PRECINCTS_SELECTION,
      },
      {
        encodedTally: assertDefined(encoded2[0]),
        precinctSelection: ALL_PRECINCTS_SELECTION,
      },
    ],
  });
  expect(combined).toEqual(
    buildElectionResultsFixture({
      election,
      contestResultsSummaries: {
        'zoo-council-mammal': {
          type: 'candidate',
          ballots: 25,
          overvotes: 2,
          undervotes: 4,
          officialOptionTallies: {
            elephant: 5,
            kangaroo: 5,
            lion: 9,
          },
        },
        'aquarium-council-fish': {
          type: 'candidate',
          ballots: 25,
          overvotes: 0,
          undervotes: 0,
          officialOptionTallies: {
            pufferfish: 5,
            'manta-ray': 5,
            'write-in': 15,
          },
        },
        fishing: {
          type: 'yesno',
          ballots: 25,
          overvotes: 3,
          undervotes: 2,
          yesTally: 10,
          noTally: 10,
        },
        'new-zoo-pick': {
          type: 'yesno',
          ballots: 15,
          overvotes: 13,
          undervotes: 2,
          yesTally: 6,
          noTally: 4,
        },
      },
      includeGenericWriteIn: true,
      cardCounts: { bmd: [], hmpb: [] },
    }).contestResults
  );
});

test('combineCompressedElectionResults - can combine results from different precincts', () => {
  const electionEitherNeither =
    electionWithMsEitherNeitherFixtures.readElection();

  // Choose two precincts with different contests.
  const singlePrecinctSelectionPrecinct1 = singlePrecinctSelectionFor('6522');
  const singlePrecinctSelectionPrecinct2 = singlePrecinctSelectionFor('6525');

  const mockResultsPrecinct1 = buildElectionResultsFixture({
    election: electionEitherNeither,
    cardCounts: {
      bmd: [10],
      hmpb: [],
    },
    contestResultsSummaries: {
      // Add results for a contest in all precincts
      '750000015': {
        type: 'yesno',
        ballots: 10,
        yesTally: 4,
        noTally: 6,
      },
      // Add results for a contest in only this precinct
      '775020903': {
        type: 'candidate',
        ballots: 10,
        undervotes: 1,
        overvotes: 2,
        officialOptionTallies: {
          '775032021': 5,
          '775032022': 2,
        },
      },
    },
    includeGenericWriteIn: true,
  });

  const mockResultsPrecinct2 = buildElectionResultsFixture({
    election: electionEitherNeither,
    cardCounts: {
      bmd: [10],
      hmpb: [],
    },
    contestResultsSummaries: {
      // Add results for a contest in all precincts
      '750000015': {
        type: 'yesno',
        ballots: 5,
        undervotes: 1,
        overvotes: 1,
        yesTally: 2,
        noTally: 1,
      },
      // Add results for a contest in only this precinct
      '775020902': {
        type: 'candidate',
        ballots: 5,
        undervotes: 1,
        overvotes: 0,
        officialOptionTallies: {
          '775032019': 3,
          '775032020': 1,
        },
      },
    },
    includeGenericWriteIn: true,
  });

  const encodedTallyPrecinct1 = compressAndEncodeTally({
    election: electionEitherNeither,
    results: mockResultsPrecinct1,
    precinctSelection: singlePrecinctSelectionPrecinct1,
    numPages: 1,
  });
  const encodedTallyPrecinct2 = compressAndEncodeTally({
    election: electionEitherNeither,
    results: mockResultsPrecinct2,
    precinctSelection: singlePrecinctSelectionPrecinct2,
    numPages: 1,
  });
  expect(encodedTallyPrecinct1[0]).toMatchInlineSnapshot(
    `"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQACAAoABQACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAoABAAGAAAAAAAAAAAAAAA"`
  );
  expect(encodedTallyPrecinct2[0]).toMatchInlineSnapshot(
    `"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAUAAwABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAEABQACAAEAAAAAAAAAAAAAAA"`
  );

  const combinedResults = combineAndDecodeCompressedElectionResults({
    election: electionEitherNeither,
    encodedCompressedTallies: [
      {
        precinctSelection: singlePrecinctSelectionPrecinct1,
        encodedTally: assertDefined(encodedTallyPrecinct1[0]),
      },
      {
        precinctSelection: singlePrecinctSelectionPrecinct2,
        encodedTally: assertDefined(encodedTallyPrecinct2[0]),
      },
    ],
  });

  // Results should contain all contests
  expect(Object.keys(combinedResults)).toHaveLength(
    electionEitherNeither.contests.length
  );

  expect(combinedResults['750000015']).toMatchObject({
    ballots: 15,
    overvotes: 1,
    undervotes: 1,
    tallies: expect.objectContaining({
      '750000088': 6,
      '750000089': 7,
    }),
  });

  expect(combinedResults['775020903']).toMatchObject({
    ballots: 10,
    overvotes: 2,
    undervotes: 1,
    tallies: {
      '775032021': { id: '775032021', tally: 5 },
      '775032022': { id: '775032022', tally: 2 },
    },
  });

  expect(combinedResults['775020902']).toMatchObject({
    ballots: 5,
    overvotes: 0,
    undervotes: 1,
    tallies: {
      '775032019': { id: '775032019', tally: 3 },
      '775032020': { id: '775032020', tally: 1 },
    },
  });

  // This contests is not on either precincts ballot
  expect(combinedResults['775020901']).toMatchObject({
    ballots: 0,
    overvotes: 0,
    undervotes: 0,
  });
});

test('areContestResultsValid', () => {
  const validCandidateContestResults: Tabulation.ContestResults = {
    ballots: 50,
    contestId: 'contest-1',
    contestType: 'candidate',
    overvotes: 10,
    undervotes: 30,
    votesAllowed: 2,
    tallies: {
      candidate1: { id: 'candidate1', name: 'Candidate 1', tally: 0 },
      candidate2: { id: 'candidate2', name: 'Candidate 2', tally: 20 },
      candidate3: { id: 'candidate3', name: 'Candidate 3', tally: 40 },
    },
  };

  const validYesNoContestResults: Tabulation.YesNoContestResults = {
    ballots: 50,
    contestId: 'contest-1',
    contestType: 'yesno',
    overvotes: 10,
    undervotes: 5,
    tallies: {
      yes: 25,
      no: 10,
    },
  };

  const validStraightPartyContestResults: Tabulation.StraightPartyContestResults =
    {
      ballots: 50,
      contestId: 'contest-1',
      contestType: 'straight-party',
      overvotes: 10,
      undervotes: 5,
      tallies: {
        'party-1': 20,
        'party-2': 10,
        'party-3': 5,
      },
    };

  expect(areContestResultsValid(validCandidateContestResults)).toEqual(true);
  expect(areContestResultsValid(validYesNoContestResults)).toEqual(true);
  expect(areContestResultsValid(validStraightPartyContestResults)).toEqual(
    true
  );

  expect(
    areContestResultsValid({
      ...validCandidateContestResults,
      overvotes: validCandidateContestResults.overvotes - 1,
    })
  ).toEqual(false);
  expect(
    areContestResultsValid({
      ...validCandidateContestResults,
      undervotes: validCandidateContestResults.undervotes - 1,
    })
  ).toEqual(false);
  expect(
    areContestResultsValid({
      ...validCandidateContestResults,
      tallies: {
        ...validCandidateContestResults.tallies,
        candidate1: {
          id: 'candidate1',
          name: 'Candidate 1',
          tally: validCandidateContestResults.tallies['candidate1']!.tally + 1,
        },
      },
    })
  ).toEqual(false);

  expect(
    areContestResultsValid({
      ...validYesNoContestResults,
      overvotes: validYesNoContestResults.overvotes - 1,
    })
  ).toEqual(false);
  expect(
    areContestResultsValid({
      ...validYesNoContestResults,
      undervotes: validYesNoContestResults.undervotes - 1,
    })
  ).toEqual(false);
  expect(
    areContestResultsValid({
      ...validYesNoContestResults,
      tallies: {
        ...validYesNoContestResults.tallies,
        yes: validYesNoContestResults.tallies['yes']! + 1,
      },
    })
  ).toEqual(false);
  expect(
    areContestResultsValid({
      ...validYesNoContestResults,
      tallies: {
        ...validYesNoContestResults.tallies,
        no: validYesNoContestResults.tallies['no']! + 1,
      },
    })
  ).toEqual(false);

  expect(
    areContestResultsValid({
      ...validStraightPartyContestResults,
      overvotes: validStraightPartyContestResults.overvotes - 1,
    })
  ).toEqual(false);
  expect(
    areContestResultsValid({
      ...validStraightPartyContestResults,
      undervotes: validStraightPartyContestResults.undervotes - 1,
    })
  ).toEqual(false);
  expect(
    areContestResultsValid({
      ...validStraightPartyContestResults,
      tallies: {
        ...validStraightPartyContestResults.tallies,
        'party-1': validStraightPartyContestResults.tallies['party-1']! + 1,
      },
    })
  ).toEqual(false);
});
