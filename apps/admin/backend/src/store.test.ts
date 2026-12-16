import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import {
  type ElectionInfoUpdate,
  splitCandidateNames,
} from '@votingworks/election-definition-backend';
import {
  electionFamousNames2021Fixtures,
  electionPrimaryPrecinctSplitsFixtures,
  electionTwoPartyPrimaryFixtures,
  makeTemporaryDirectory,
  makeTemporaryFile,
} from '@votingworks/fixtures';
import {
  Admin,
  AdjudicationReason,
  type CandidateContest,
  Tabulation,
  DEFAULT_SYSTEM_SETTINGS,
  type BallotStyle,
  type BallotStyleGroupId,
  type Id,
  type Election,
  type ElectionRegisteredVoterCountsByParty,
  type Party,
  type PollingPlace,
  type Precinct,
  type SystemSettings,
  type YesNoContest,
  type BallotCandidateOrderings,
  type BallotPositions,
  type CandidateOrderings,
  getContests,
  getPrimaryElectionType,
  hasSplits,
  type SheetPositions,
  type ContestPosition,
  HmpbBallotPaperSize,
  LanguageCode,
  validateCandidateOrderings,
} from '@votingworks/types';
import {
  assert,
  assertDefined,
  DateWithoutTime,
  err,
  find,
  ok,
  typedAs,
  type Result,
} from '@votingworks/basics';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  asStoredElectionDefinition,
  createElectionDefinition,
  createElectionDefinitionCdf,
  createUnnormalizedElectionDefinition,
  toSplitFileElection,
} from '@votingworks/test-utils';
import { mockBaseLogger } from '@votingworks/logging';
import type { ElectionPackageError } from '@votingworks/backend';
import { createElectionPackageZipArchive } from '@votingworks/backend/test-utils';
import {
  generateElectionBasedSubfolderName,
  getGroupedBallotStyles,
} from '@votingworks/utils';
import {
  addMockCvrFileToStore,
  type MockCastVoteRecordFile,
} from '../test/mock_cvr_file.ts';
import { Store } from './store.ts';
import type {
  ElectionRecord,
  ManualResultsVotingMethod,
  ScannerBatch,
} from './types.ts';
import { STALE_MACHINE_THRESHOLD_MS } from './globals.ts';
import { writeTempElectionZip } from '../test/app.ts';

vi.mock(import('@votingworks/types'), async (importActual) => {
  const actual = await importActual();
  return {
    ...actual,
    validateCandidateOrderings: vi.fn(actual.validateCandidateOrderings),
  };
});

const systemSettings: SystemSettings = {
  ...DEFAULT_SYSTEM_SETTINGS,
  enableEarlyVoting: true,
};

test('create a file store', () => {
  const tmpDir = makeTemporaryDirectory();
  const tmpDbPath = join(tmpDir, 'ballots.db');
  const store = Store.fileStore(
    tmpDbPath,
    join(tmpDir, 'ballot-images'),
    join(tmpDir, 'election-packages'),
    mockBaseLogger({ fn: vi.fn })
  );

  expect(store).toBeInstanceOf(Store);
  expect(store.getDbPath()).toEqual(tmpDbPath);
}, 30_000);

test('create a memory store', () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  expect(store).toBeInstanceOf(Store);
  expect(store.getDbPath()).toEqual(':memory:');
});

test('getAllBallotImagePaths distinguishes no images from no election', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const store = Store.memoryStore(makeTemporaryDirectory());
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  // An election that simply has no adjudicated ballots has no images, which is
  // a perfectly good backup.
  expect(store.getAllBallotImagePaths(electionId)).toEqual([]);

  // The `elections` row id is what this takes; anything else — an
  // election-definition id, say — would otherwise look the same as the above.
  expect(() =>
    store.getAllBallotImagePaths(electionDefinition.election.id)
  ).toThrow(`Election not found: ${electionDefinition.election.id}`);
});

test('closing a store is terminal', () => {
  const store = Store.memoryStore(makeTemporaryDirectory());

  expect(store.getCurrentElectionId()).toBeUndefined();
  store.close();

  expect(() => store.getCurrentElectionId()).toThrow(
    'database client for :memory: is closed'
  );
});

test('`using` closes the store at the end of the scope', () => {
  let storeRef: Store;

  {
    using store = Store.memoryStore(makeTemporaryDirectory());
    expect(store.getCurrentElectionId()).toBeUndefined();
    storeRef = store;
  }

  expect(() => storeRef.getCurrentElectionId()).toThrow(
    'database client for :memory: is closed'
  );
});

test('import an election package', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const electionPackageFileContents = await createElectionPackageZipArchive({
    electionDefinition,
    systemSettings,
  });
  const electionPackageHash = createHash('sha256')
    .update(electionPackageFileContents)
    .digest('hex');

  const store = Store.memoryStore(makeTemporaryDirectory());
  const importResult = await store.importElectionPackage({
    packagePath: makeTemporaryFile({ content: electionPackageFileContents }),
  });
  const { electionId, electionPackage } = importResult.unsafeUnwrap();
  expect(electionPackage.electionDefinition).toEqual(
    asStoredElectionDefinition(electionDefinition)
  );
  expect(electionPackage.systemSettings).toEqual(systemSettings);

  store.assertElectionExists(electionId);
  expect(store.getElections().map((r) => r.id)).toContain(electionId);

  expect(store.getElection(electionId)).toEqual({
    createdAt: expect.anything(),
    electionDefinition: asStoredElectionDefinition(electionDefinition),
    id: electionId,
    isOfficialResults: false,
    electionPackageHash,
  });
  expect(
    readFileSync(assertDefined(store.getElectionPackageFilePath(electionId)))
  ).toEqual(electionPackageFileContents);

  expect(store.getElection('nonexistent-id')).toEqual(undefined);
  expect(store.getElectionPackageFilePath('nonexistent-id')).toEqual(undefined);
});

describe('importElectionPackage populates candidate_orderings', () => {
  const fixtures = electionFamousNames2021Fixtures;

  test('for single-file elections', async () => {
    const store = Store.memoryStore(makeTemporaryDirectory());
    const fixtureElection = fixtures.readElection();

    const inputElection: Election = {
      ...fixtureElection,
      ballotStyles: [
        ...fixtureElection.ballotStyles,
        // Coverage for ballot style group de-duplication:
        {
          ...fixtureElection.ballotStyles[0]!,
          id: 'group1_lang1',
          groupId: 'group1',
        },
        {
          ...fixtureElection.ballotStyles[0]!,
          id: 'group1_lang2',
          groupId: 'group1',
        },
      ],
    };

    const { election, electionId } = await configure(store, {
      electionData: Buffer.from(JSON.stringify(inputElection)),
      settings: { ...DEFAULT_SYSTEM_SETTINGS, splitElectionDefinition: false },
    });

    assert(election.ballotStyles.some((bs) => bs.orderedCandidatesByContest));

    for (const bs of election.ballotStyles) {
      expect(
        store.getCandidateOrderings({
          ballotStyleGroupId: bs.groupId,
          electionId,
        })
      ).toEqual(bs.orderedCandidatesByContest ?? null);

      expect(
        store.getCandidateOrderings({
          ballotStyleGroupId: bs.groupId,
          electionId: 'invalid',
        })
      ).toBeNull();
    }

    expect(
      store.getCandidateOrderings({
        ballotStyleGroupId: 'no-orderings',
        electionId,
      })
    ).toBeNull();
  });

  test('for split-file elections', async () => {
    const store = Store.memoryStore(makeTemporaryDirectory());

    const splitElection = toSplitFileElection(fixtures.readElection());
    const { ballotPositions, candidateOrderings } = splitElection;

    const candidateOrderingsBatchSize = 2;
    assert(candidateOrderings.length > candidateOrderingsBatchSize);

    const { electionId } = await configure(store, {
      ballotPositions,
      candidateOrderingsBatchSize,
      candidateOrderings,
      electionData: Buffer.from(JSON.stringify(splitElection.election)),
      settings: { ...DEFAULT_SYSTEM_SETTINGS, splitElectionDefinition: true },
    });

    for (const { ballotStyleGroupId, orderings } of candidateOrderings) {
      expect(
        store.getCandidateOrderings({ ballotStyleGroupId, electionId })
      ).toEqual(orderings);

      expect(
        store.getCandidateOrderings({
          ballotStyleGroupId,
          electionId: 'invalid',
        })
      ).toBeNull();
    }

    expect(
      store.getCandidateOrderings({
        ballotStyleGroupId: 'no-orderings',
        electionId,
      })
    ).toBeNull();
  });

  test('cleans up election data on error', async () => {
    const store = Store.memoryStore(makeTemporaryDirectory());

    const splitElection = toSplitFileElection(fixtures.readElection());
    const { ballotPositions, candidateOrderings } = splitElection;

    candidateOrderings.push({
      invalid: 'orderings',
    } as unknown as BallotCandidateOrderings);

    const res = configure(store, {
      ballotPositions,
      candidateOrderings,
      electionData: fixtures.electionJson.asBuffer(),
      settings: { ...DEFAULT_SYSTEM_SETTINGS, splitElectionDefinition: true },
    });

    await expect(res).rejects.toThrow();
    expect(store.getElections()).toHaveLength(0);
    expect(readdirSync(store.getElectionPackagesPath())).toEqual([]);
  });

  test('rolls back and returns error for failed contest validation', async () => {
    const store = Store.memoryStore(makeTemporaryDirectory());
    const splitElection = toSplitFileElection(fixtures.readElection());
    const { ballotPositions, candidateOrderings } = splitElection;
    const firstGroupId = candidateOrderings[0]!.ballotStyleGroupId;

    vi.mocked(validateCandidateOrderings).mockImplementationOnce(() => [
      { contestId: 'cc1', message: 'err1' },
      { contestId: 'cc2', message: 'err2' },
    ]);

    const res = await configureFallible(store, {
      ballotPositions,
      candidateOrderings,
      electionData: fixtures.electionJson.asBuffer(),
      settings: { ...DEFAULT_SYSTEM_SETTINGS, splitElectionDefinition: true },
    });

    const expectedMessage = new RegExp(
      `invalid candidate ordering .+ '${firstGroupId}', contest 'cc1': err1`
    );
    expect(res.err()).toEqual({
      message: expect.stringMatching(expectedMessage),
      type: 'invalid-election',
    });

    expect(store.getElections()).toHaveLength(0);
    expect(readdirSync(store.getElectionPackagesPath())).toEqual([]);
  });

  test('rolls back and returns error for failed candidate validation', async () => {
    const store = Store.memoryStore(makeTemporaryDirectory());
    const splitElection = toSplitFileElection(fixtures.readElection());
    const { ballotPositions, candidateOrderings } = splitElection;
    const secondGroupId = candidateOrderings[1]!.ballotStyleGroupId;

    vi.mocked(validateCandidateOrderings)
      .mockImplementationOnce(() => [])
      .mockImplementationOnce(() => [
        { contestId: 'cc2', candidateId: 'can3', message: 'err2' },
      ]);

    const res = await configureFallible(store, {
      ballotPositions,
      candidateOrderingsBatchSize: 1,
      candidateOrderings,
      electionData: fixtures.electionJson.asBuffer(),
      settings: { ...DEFAULT_SYSTEM_SETTINGS, splitElectionDefinition: true },
    });

    const expectedMessage = new RegExp(
      `'${secondGroupId}', contest 'cc2', candidate 'can3': err2`
    );
    expect(res.err()).toEqual({
      message: expect.stringMatching(expectedMessage),
      type: 'invalid-election',
    });

    expect(store.getElections()).toHaveLength(0);
    expect(readdirSync(store.getElectionPackagesPath())).toEqual([]);
  });

  test('rolls back and returns error for invalid ballot style group ID', async () => {
    const store = Store.memoryStore(makeTemporaryDirectory());
    const splitElection = toSplitFileElection(fixtures.readElection());
    const { ballotPositions, candidateOrderings } = splitElection;

    const orderingsWithInvalidGroup: BallotCandidateOrderings[] = [
      ...candidateOrderings,
      { ...candidateOrderings[0]!, ballotStyleGroupId: 'invalid-group' },
    ];

    const res = await configureFallible(store, {
      ballotPositions,
      candidateOrderings: orderingsWithInvalidGroup,
      electionData: fixtures.electionJson.asBuffer(),
      settings: { ...DEFAULT_SYSTEM_SETTINGS, splitElectionDefinition: true },
    });

    const expectedMessage = `invalid ballot style group ID 'invalid-group'`;
    expect(res.err()).toEqual({
      message: expect.stringContaining(expectedMessage),
      type: 'invalid-election',
    });

    expect(store.getElections()).toHaveLength(0);
    expect(readdirSync(store.getElectionPackagesPath())).toEqual([]);
  });

  test('rolls back and returns error for repeated ballot style group ID', async () => {
    const store = Store.memoryStore(makeTemporaryDirectory());
    const splitElection = toSplitFileElection(fixtures.readElection());
    const { ballotPositions, candidateOrderings } = splitElection;

    const orderingsWithRepeatedGroup: BallotCandidateOrderings[] = [
      ...candidateOrderings,
      candidateOrderings[0]!,
    ];

    const res = await configureFallible(store, {
      ballotPositions,
      candidateOrderings: orderingsWithRepeatedGroup,
      electionData: fixtures.electionJson.asBuffer(),
      settings: { ...DEFAULT_SYSTEM_SETTINGS, splitElectionDefinition: true },
    });

    expect(res.err()).toEqual({
      message: expect.stringContaining('duplicate candidate orderings'),
      type: 'invalid-election',
    });

    expect(store.getElections()).toHaveLength(0);
    expect(readdirSync(store.getElectionPackagesPath())).toEqual([]);
  });

  interface ConfigureParams {
    ballotPositions?: BallotPositions[];
    candidateOrderings?: BallotCandidateOrderings[];
    candidateOrderingsBatchSize?: number;
    electionData: Buffer;
    settings: SystemSettings;
  }

  async function configure(store: Store, p: ConfigureParams) {
    return (await configureFallible(store, p)).unsafeUnwrap();
  }

  async function configureFallible(
    store: Store,
    p: ConfigureParams
  ): Promise<
    Result<{ election: Election; electionId: string }, ElectionPackageError>
  > {
    const importResult = await store.importElectionPackage({
      candidateOrderingsBatchSize: p.candidateOrderingsBatchSize,
      packagePath: await writeTempElectionZip({
        ballotPositions: p.ballotPositions,
        candidateOrderings: p.candidateOrderings,
        electionDefinition: {
          ballotHash: 'unused',
          election: 'unused' as unknown as Election,
          electionData: p.electionData,
        },
        systemSettings: p.settings,
      }),
    });
    if (importResult.isErr()) return importResult;

    const { electionId } = importResult.ok();

    const election = assertDefined(
      store.getElection(electionId)?.electionDefinition.election
    );

    return ok({ election, electionId });
  }
});

describe('max sheets per ballot', () => {
  const fixtures = electionFamousNames2021Fixtures;

  const mockContestPosition: ContestPosition = {
    contestId: 'mayor',
    bounds: { row: 0, column: 0, width: 0, height: 0 },
    options: [
      {
        type: 'option',
        bubbleCenter: { row: 0, column: 0 },
        bounds: { row: 0, column: 0, width: 0, height: 0 },
        optionId: 'sherlock-holmes',
      },
    ],
  };

  const singleSheetPositions: SheetPositions = [[mockContestPosition], []];

  function makePositions(p: { count: number }): SheetPositions[] {
    return Array.from({ length: p.count }, () => singleSheetPositions);
  }

  test('is set correctly for single-file elections', async () => {
    const baseElection = fixtures.readElection();
    const [bs1, bs2, bs3] = baseElection.ballotStyles;

    const election: Election = {
      ...baseElection,
      ballotStyles: [
        { ...bs1!, ballotPositions: makePositions({ count: 1 }) },
        { ...bs2!, ballotPositions: makePositions({ count: 5 }) },
        { ...bs3!, ballotPositions: makePositions({ count: 4 }) },
      ],
    };

    const store = Store.memoryStore(makeTemporaryDirectory());
    const importResult = await store.importElectionPackage({
      packagePath: await writeTempElectionZip({
        electionDefinition: {
          ballotHash: 'unused',
          election,
          electionData: Buffer.from(JSON.stringify(election)),
        },
      }),
    });

    const { electionId } = importResult.unsafeUnwrap();
    expect(store.getMaxSheetsPerBallot({ electionId })).toEqual(5);
  });

  test('is set correctly for split-file elections', async () => {
    const splitElection = toSplitFileElection(fixtures.readElection());
    const { candidateOrderings, election } = splitElection;
    const [bs1, bs2, bs3] = election.ballotStyles;

    const store = Store.memoryStore(makeTemporaryDirectory());
    const importResult = await store.importElectionPackage({
      packagePath: await writeTempElectionZip({
        ballotPositions: [
          { ballotStyleId: bs1!.id, positions: makePositions({ count: 1 }) },
          { ballotStyleId: bs2!.id, positions: makePositions({ count: 5 }) },
          { ballotStyleId: bs3!.id, positions: makePositions({ count: 4 }) },
        ],
        candidateOrderings,
        electionDefinition: {
          ballotHash: 'unused',
          election,
          electionData: Buffer.from(JSON.stringify(election)),
        },
        systemSettings: {
          ...DEFAULT_SYSTEM_SETTINGS,
          splitElectionDefinition: true,
        },
      }),
    });

    const { electionId } = importResult.unsafeUnwrap();
    expect(store.getMaxSheetsPerBallot({ electionId })).toEqual(5);
  });

  test('configuration is rolled back and returns error for invalid ballot positions', async () => {
    const splitElection = toSplitFileElection(fixtures.readElection());
    const { candidateOrderings, election } = splitElection;
    const [bs1, bs2] = election.ballotStyles;

    const store = Store.memoryStore(makeTemporaryDirectory());
    const importResult = await store.importElectionPackage({
      packagePath: await writeTempElectionZip({
        ballotPositions: [
          { ballotStyleId: bs1!.id, positions: makePositions({ count: 1 }) },
          { ballotStyleId: bs2!.id, positions: makePositions({ count: 5 }) },
          // @ts-expect-error - testing invalid schema
          { ballotStyleGroupId: 'dud', positions: makePositions({ count: 4 }) },
        ],
        candidateOrderings,
        electionDefinition: {
          ballotHash: 'unused',
          election,
          electionData: Buffer.from(JSON.stringify(election)),
        },
        systemSettings: {
          ...DEFAULT_SYSTEM_SETTINGS,
          splitElectionDefinition: true,
        },
      }),
    });

    expect(importResult).toEqual(
      err<void, ElectionPackageError>({
        type: 'invalid-election',
        message: expect.stringContaining('ballotStyleId'),
      })
    );
    expect(store.getElections()).toHaveLength(0);
    expect(readdirSync(store.getElectionPackagesPath())).toEqual([]);
  });

  test('getMaxSheetsPerBallot returns 0 if no positions exist', async () => {
    const baseElection = fixtures.readElection();
    const [bs1, bs2, bs3] = baseElection.ballotStyles;

    const election: Election = {
      ...baseElection,
      ballotStyles: [
        { ...bs1!, ballotPositions: undefined },
        { ...bs2!, ballotPositions: undefined },
        { ...bs3!, ballotPositions: undefined },
      ],
    };

    const store = Store.memoryStore(makeTemporaryDirectory());
    const importResult = await store.importElectionPackage({
      packagePath: await writeTempElectionZip({
        electionDefinition: {
          ballotHash: 'unused',
          election,
          electionData: Buffer.from(JSON.stringify(election)),
        },
      }),
    });

    const { electionId } = importResult.unsafeUnwrap();
    expect(store.getMaxSheetsPerBallot({ electionId })).toEqual(0);
  });
});

test('getElectionPackageHash()', async () => {
  const fixtures = electionTwoPartyPrimaryFixtures;
  const electionDefinition = fixtures.readElectionDefinition();
  const packagePath = await writeTempElectionZip({
    electionDefinition,
    systemSettings,
  });
  const electionPackageHash = createHash('sha256')
    .update(readFileSync(packagePath))
    .digest('hex');

  const store = Store.memoryStore(makeTemporaryDirectory());
  const importResult = await store.importElectionPackage({ packagePath });
  const { electionId } = importResult.unsafeUnwrap();

  expect(store.getElectionPackageHash(electionId)).toEqual(electionPackageHash);
  expect(store.getElectionPackageHash('invalid_id')).toBeUndefined();
});

test('reads election metadata without parsing the election definition', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const store = Store.memoryStore(makeTemporaryDirectory());
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  const { election } = electionDefinition;
  expect(store.getElectionMetadata(electionId)).toEqual({
    id: election.id,
    title: election.title,
    date: election.date,
    jurisdictionName: election.jurisdiction.name,
    state: election.state,
  });
  expect(store.getElectionBasedSubfolderName(electionId)).toEqual(
    generateElectionBasedSubfolderName(election, electionDefinition.ballotHash)
  );

  expect(store.getElectionMetadata('nonexistent-id')).toEqual(undefined);
  expect(store.getElectionBasedSubfolderName('nonexistent-id')).toEqual(
    undefined
  );
});

test('getElection returns the election as zod normalized it on import', async () => {
  const unnormalized = createUnnormalizedElectionDefinition(
    electionTwoPartyPrimaryFixtures.readElection()
  );
  const store = Store.memoryStore(makeTemporaryDirectory());
  const { electionId } = (
    await store.importElectionPackage({
      packagePath: await writeTempElectionZip({
        electionDefinition: unnormalized,
        systemSettings,
      }),
    })
  ).unsafeUnwrap();

  const { election: readBack } = assertDefined(
    store.getElection(electionId)
  ).electionDefinition;
  expect(readBack).toEqual(unnormalized.election);
  expect(hasSplits(assertDefined(readBack.precincts[0]))).toEqual(false);
});

test('reads election metadata from a CDF election definition', async () => {
  const { election: vxfElection } =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const cdfElectionDefinition = createElectionDefinitionCdf(vxfElection);
  const store = Store.memoryStore(makeTemporaryDirectory());
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition: cdfElectionDefinition,
      systemSettings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  const { election } = cdfElectionDefinition;
  expect(store.getElectionMetadata(electionId)).toEqual({
    id: election.id,
    title: election.title,
    date: election.date,
    jurisdictionName: election.jurisdiction.name,
    state: election.state,
  });
  expect(store.getElectionBasedSubfolderName(electionId)).toEqual(
    generateElectionBasedSubfolderName(
      election,
      cdfElectionDefinition.ballotHash
    )
  );
});

test('addElection surfaces the copy error when the package source is missing', async () => {
  const tempDirectory = makeTemporaryDirectory();
  const store = Store.memoryStore(tempDirectory);
  await expect(
    store.importElectionPackage({
      packagePath: join(tempDirectory, 'does-not-exist.zip'),
    })
  ).rejects.toThrow(/ENOENT/);

  expect(readdirSync(join(tempDirectory, 'election-packages'))).toEqual([]);
});

test('importElectionPackage returns an error for an invalid election', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();

  const tempDirectory = makeTemporaryDirectory();
  const store = Store.memoryStore(tempDirectory);
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition: {
        ...electionDefinition,
        electionData: Buffer.concat([
          electionDefinition.electionData,
          Buffer.of(0x00),
        ]),
      },
    }),
  });

  expect(importResult.err()).toMatchObject({ type: 'invalid-election' });
  expect(store.getElections()).toHaveLength(0);
});

test('setRegisteredVoterCounts and getRegisteredVoterCounts with precinct-only counts', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());

  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();

  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
      registeredVoterCounts: { 'precinct-1': 500, 'precinct-2': 300 },
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  expect(store.getRegisteredVoterCounts(electionId)).toEqual({
    'precinct-1': { total: 500 },
    'precinct-2': { total: 300 },
  });
});

test('setRegisteredVoterCounts and getRegisteredVoterCounts with split precinct counts', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());

  const electionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();

  // precinct-c2 has splits; precinct-c1-w1-1 does not
  const counts: ElectionRegisteredVoterCountsByParty = {
    'precinct-c1-w1-1': { total: 400 },
    'precinct-c2': {
      splits: {
        'precinct-c2-split-1': { total: 200 },
        'precinct-c2-split-2': { total: 150 },
      },
    },
  };

  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
      registeredVoterCountsByParty: counts,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  expect(store.getRegisteredVoterCounts(electionId)).toEqual(counts);
});

test('importElectionPackage prefers registered voter counts broken out by party', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());

  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();

  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
      registeredVoterCounts: { 'precinct-1': 500 },
      registeredVoterCountsByParty: { 'precinct-1': { total: 400 } },
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  expect(store.getRegisteredVoterCounts(electionId)).toEqual({
    'precinct-1': { total: 400 },
  });
});

test('assert election exists', () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  expect(() => store.assertElectionExists('foo')).toThrowError(
    'Election not found: foo'
  );
});

test('setElectionResultsOfficial', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());

  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  expect(store.getElection(electionId)).toEqual(
    expect.objectContaining(
      typedAs<Partial<ElectionRecord>>({
        isOfficialResults: false,
      })
    )
  );

  store.setElectionResultsOfficial(electionId, true);

  expect(store.getElection(electionId)).toEqual(
    expect.objectContaining(
      typedAs<Partial<ElectionRecord>>({
        isOfficialResults: true,
      })
    )
  );

  store.setElectionResultsOfficial(electionId, false);

  expect(store.getElection(electionId)).toEqual(
    expect.objectContaining(
      typedAs<Partial<ElectionRecord>>({
        isOfficialResults: false,
      })
    )
  );
});

test('current election id', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());

  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  expect(store.getCurrentElectionId()).toBeUndefined();

  store.setCurrentElectionId(electionId);
  expect(store.getCurrentElectionId()).toEqual(electionId);

  store.setCurrentElectionId(undefined);
  expect(store.getCurrentElectionId()).toBeUndefined();
});

test('setMachineState and getMachineState', () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  expect(store.getMachineState()).toBeUndefined();

  store.setMachineState('DEMO');
  expect(store.getMachineState()).toEqual('DEMO');

  store.setMachineState(undefined);
  expect(store.getMachineState()).toBeUndefined();
});

test('reset keeps the machine state', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  store.setMachineState('MI');
  await store.reset();
  expect(store.getMachineState()).toEqual('MI');
});

test('saveSystemSettings and getSystemSettings write and read system settings', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());

  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({ electionDefinition }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  const retrievedSystemSettings = store.getSystemSettings(electionId);
  expect(retrievedSystemSettings).toEqual(DEFAULT_SYSTEM_SETTINGS);
});

test('scanner batches', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());

  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  expect(store.getScannerBatches(electionId)).toEqual([]);

  const scannerBatch: ScannerBatch = {
    electionId,
    batchId: 'batch-1',
    label: 'Batch 1',
    scannerId: 'VX-00-001',
    scannerMachineType: 'precinct',
    pollingPlaceId: 'polling-place-1',
    startedAt: '2024-11-05T08:00:00.000Z',
  };
  store.addScannerBatch(scannerBatch);
  expect(store.getScannerBatches(electionId)).toEqual([scannerBatch]);

  store.deleteEmptyScannerBatches(electionId);
  expect(store.getScannerBatches(electionId)).toEqual([]);
});

test('delete empty scanner batches', async () => {
  const fixtures = electionTwoPartyPrimaryFixtures;
  const electionDefinition = fixtures.readElectionDefinition();
  const { election } = electionDefinition;
  const ballotStyleGroups = getGroupedBallotStyles(election.ballotStyles);
  const ballotStyleGroup = assertDefined(ballotStyleGroups[0]);

  const store = Store.memoryStore(makeTemporaryDirectory());
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  const batchWithCvrs: ScannerBatch = {
    electionId,
    batchId: '1',
    label: 'Batch 1',
    scannerId: 'scanner-1',
    pollingPlaceId: 'polling-place-1',
    startedAt: expect.any(String),
  };

  const contest = find(
    election.contests,
    (c): c is CandidateContest => c.type === 'candidate'
  );

  addMockCvrFileToStore({
    electionId,
    store,
    mockCastVoteRecordFile: [
      {
        ballotStyleGroupId: ballotStyleGroup.id,
        batchId: batchWithCvrs.batchId,
        scannerId: batchWithCvrs.scannerId,
        precinctId: 'precinct-1',
        votingMethod: 'precinct',
        votes: { [contest.id]: [contest.candidates[0]!.id] },
        card: { type: 'bmd' },
      },
    ],
    pollingPlaceId: 'polling-place-1',
  });

  const emptyBatch: ScannerBatch = {
    electionId,
    batchId: '2',
    label: 'Batch 2',
    scannerId: 'scanner-2',
    pollingPlaceId: 'polling-place-1',
    startedAt: '2024-11-05T09:00:00.000Z',
  };

  store.addScannerBatch(emptyBatch);

  expect(store.getScannerBatches(electionId)).toEqual([
    batchWithCvrs,
    emptyBatch,
  ]);

  store.deleteEmptyScannerBatches(electionId);
  expect(store.getScannerBatches(electionId)).toEqual([batchWithCvrs]);
});

test('getScannerImportCounts groups cvr and batch counts by scanner', async () => {
  const fixtures = electionTwoPartyPrimaryFixtures;
  const electionDefinition = fixtures.readElectionDefinition();
  const { election } = electionDefinition;
  const ballotStyleGroups = getGroupedBallotStyles(election.ballotStyles);
  const ballotStyleGroup = assertDefined(ballotStyleGroups[0]);

  const store = Store.memoryStore(makeTemporaryDirectory());
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  expect(store.getScannerImportCounts(electionId)).toEqual({});

  const contest = find(
    election.contests,
    (c): c is CandidateContest => c.type === 'candidate'
  );
  function mockCvr(
    batchId: string,
    scannerId: string
  ): Parameters<
    typeof addMockCvrFileToStore
  >[0]['mockCastVoteRecordFile'][number] {
    return {
      ballotStyleGroupId: ballotStyleGroup.id,
      batchId,
      scannerId,
      precinctId: 'precinct-1',
      votingMethod: 'precinct',
      votes: { [contest.id]: [contest.candidates[0]!.id] },
      card: { type: 'bmd' },
    };
  }
  addMockCvrFileToStore({
    electionId,
    store,
    mockCastVoteRecordFile: [
      mockCvr('1', 'scanner-1'),
      mockCvr('1', 'scanner-1'),
      mockCvr('2', 'scanner-1'),
      mockCvr('3', 'scanner-2'),
    ],
    pollingPlaceId: 'polling-place-1',
  });

  expect(store.getScannerImportCounts(electionId)).toEqual({
    'scanner-1': { cvrCount: 3, batchCount: 2 },
    'scanner-2': { cvrCount: 1, batchCount: 1 },
  });
});

test('getCastVoteRecordCount counts the CVRs of one election', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  const otherElectionDefinition =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
  const otherImportResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition: otherElectionDefinition,
      systemSettings,
    }),
  });
  const { electionId: otherElectionId } = otherImportResult.unsafeUnwrap();

  expect(store.getCastVoteRecordCount(electionId)).toEqual(0);
  expect(store.getCastVoteRecordCount(otherElectionId)).toEqual(0);

  function mockCvrs(
    election: Election,
    batchId: string,
    count: number
  ): MockCastVoteRecordFile {
    const ballotStyleGroup = assertDefined(
      getGroupedBallotStyles(election.ballotStyles)[0]
    );
    const precinct = assertDefined(election.precincts[0]);
    return [
      {
        ballotStyleGroupId: ballotStyleGroup.id,
        batchId,
        scannerId: 'scanner-1',
        precinctId: precinct.id,
        votingMethod: 'precinct',
        votes: {},
        card: { type: 'bmd' },
        multiplier: count,
      },
    ];
  }
  addMockCvrFileToStore({
    electionId,
    store,
    mockCastVoteRecordFile: mockCvrs(electionDefinition.election, 'batch-1', 3),
    pollingPlaceId: 'polling-place-1',
  });
  addMockCvrFileToStore({
    electionId: otherElectionId,
    store,
    mockCastVoteRecordFile: mockCvrs(
      otherElectionDefinition.election,
      'batch-2',
      1
    ),
    pollingPlaceId: 'polling-place-1',
  });

  expect(store.getCastVoteRecordCount(electionId)).toEqual(3);
  expect(store.getCastVoteRecordCount(otherElectionId)).toEqual(1);
});

test('getWriteInCandidates returns no candidates for an empty contestIds filter', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());

  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  store.addWriteInCandidate({
    electionId,
    contestId: 'zoo-council-mammal',
    name: 'Mr. Pickles',
  });

  expect(store.getWriteInCandidates({ electionId })).toHaveLength(1);
  expect(store.getWriteInCandidates({ electionId, contestIds: [] })).toEqual(
    []
  );
});

test('manual results', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;

  const store = Store.memoryStore(makeTemporaryDirectory());
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();
  const contestId = 'zoo-council-mammal';
  const writeInCandidate = store.addWriteInCandidate({
    electionId,
    contestId,
    name: 'Mr. Pickles',
  });
  expect(store.getWriteInCandidates({ electionId })).toHaveLength(1);

  const contest = find(
    election.contests,
    (c) => c.id === contestId
  ) as CandidateContest;
  const contestResults: Tabulation.ContestResults = {
    contestId: contest.id,
    contestType: contest.type,
    votesAllowed: contest.seats,
    overvotes: 0,
    undervotes: 20,
    ballots: 10,
    tallies: {
      [writeInCandidate.id]: {
        tally: 10,
        id: writeInCandidate.id,
        name: writeInCandidate.name,
        isWriteIn: true,
      },
    },
  };
  const manualResults: Tabulation.ManualElectionResults = {
    ballotCount: 10,
    contestResults: {
      [contestId]: contestResults,
    },
  };
  const precinctId = 'precinct-1';
  const ballotStyleGroupId: BallotStyleGroupId = '1M';
  const votingMethod: ManualResultsVotingMethod = 'precinct';

  store.setManualResults({
    electionId,
    precinctId,
    ballotStyleGroupId,
    votingMethod,
    manualResults,
  });
  expect(store.getManualResults({ election, electionId })).toMatchObject([
    { precinctId, ballotStyleGroupId, votingMethod, manualResults },
  ]);
  expect(
    store.getManualResults({
      election,
      electionId,
      filter: {
        precinctIds: [precinctId],
        ballotStyleGroupIds: [ballotStyleGroupId],
        votingMethods: [votingMethod],
      },
    })
  ).toMatchObject([
    { precinctId, ballotStyleGroupId, votingMethod, manualResults },
  ]);
  expect(store.getWriteInCandidates({ electionId })).toHaveLength(1);

  // update the results, without changing the write-in candidate reference
  const editedManualResults: Tabulation.ManualElectionResults = {
    ...manualResults,
    ballotCount: 11,
  };
  store.setManualResults({
    electionId,
    precinctId,
    ballotStyleGroupId,
    votingMethod,
    manualResults: editedManualResults,
  });
  expect(store.getManualResults({ election, electionId })).toMatchObject([
    {
      precinctId,
      ballotStyleGroupId,
      votingMethod,
      manualResults: editedManualResults,
    },
  ]);
  expect(store.getWriteInCandidates({ electionId })).toHaveLength(1);

  // update the results, and change the write-in candidate reference
  const noWriteInManualResults: Tabulation.ManualElectionResults = {
    ballotCount: 11,
    contestResults: {
      ...manualResults.contestResults,
      [contestId]: {
        ...contestResults,
        tallies: {},
      },
    },
  };
  store.setManualResults({
    electionId,
    precinctId,
    ballotStyleGroupId,
    votingMethod,
    manualResults: noWriteInManualResults,
  });
  expect(store.getManualResults({ election, electionId })).toMatchObject([
    {
      precinctId,
      ballotStyleGroupId,
      votingMethod,
      manualResults: noWriteInManualResults,
    },
  ]);
  // write-in should be deleted as it has no references anymore
  expect(store.getWriteInCandidates({ electionId })).toHaveLength(0);

  store.deleteAllManualResults({ electionId });
  expect(store.getManualResults({ election, electionId })).toEqual([]);
});

test('manual results - early_voting is a valid votingMethod', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;

  const store = Store.memoryStore(makeTemporaryDirectory());
  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      electionDefinition,
      systemSettings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  const precinctId = 'precinct-1';
  const ballotStyleGroupId: BallotStyleGroupId = '1M';
  const simpleResults: Tabulation.ManualElectionResults = {
    ballotCount: 10,
    contestResults: {},
  };

  store.setManualResults({
    electionId,
    precinctId,
    ballotStyleGroupId,
    votingMethod: 'precinct',
    manualResults: simpleResults,
  });
  store.setManualResults({
    electionId,
    precinctId,
    ballotStyleGroupId,
    votingMethod: 'early_voting',
    manualResults: { ...simpleResults, ballotCount: 25 },
  });

  expect(
    store.getManualResults({
      election,
      electionId,
      filter: { votingMethods: ['precinct'] },
    })
  ).toMatchObject([
    { votingMethod: 'precinct', manualResults: { ballotCount: 10 } },
  ]);

  expect(
    store.getManualResults({
      election,
      electionId,
      filter: { votingMethods: ['early_voting'] },
    })
  ).toMatchObject([
    { votingMethod: 'early_voting', manualResults: { ballotCount: 25 } },
  ]);
});

function expectArrayMatch<T>(actual: T[], expected: T[]) {
  expect(actual).toHaveLength(expected.length);
  for (const item of expected) expect(actual).toContainEqual(item);
  for (const item of actual) expect(expected).toContainEqual(item);
}

describe('getTabulationGroups', () => {
  let store: Store;
  let electionId: Id;
  let election: Election;

  beforeAll(async () => {
    store = Store.memoryStore(makeTemporaryDirectory());

    const electionDefinition =
      electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
    electionId = (
      await store.importElectionPackage({
        packagePath: await writeTempElectionZip({
          electionDefinition,
          systemSettings,
        }),
      })
    ).unsafeUnwrap().electionId;
    election = electionPrimaryPrecinctSplitsFixtures.readElection();
  });

  test('no groupings', () => {
    expect(store.getTabulationGroups({ electionId, election })).toEqual([{}]);
  });

  test('unsupported groupings', () => {
    expect(
      store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByBatch: true },
      })
    ).toEqual([{}]);
  });

  test('invalid filter', () => {
    expect(
      store.getTabulationGroups({
        electionId,
        election,
        filter: {
          precinctIds: [],
        },
      })
    ).toEqual([]);
  });

  test('by precinct', () => {
    expect(
      store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByPrecinct: true },
      })
    ).toEqual(
      election.precincts.map((precinct) => ({ precinctId: precinct.id }))
    );
  });

  test('by ballot style', () => {
    expectArrayMatch(
      store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByBallotStyle: true },
      }),
      getGroupedBallotStyles(election.ballotStyles).map((ballotStyleGroup) => ({
        ballotStyleGroupId: ballotStyleGroup.id,
      }))
    );
  });

  test('by party', () => {
    expectArrayMatch(
      store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByParty: true },
      }),
      [{ partyId: '0' }, { partyId: '1' }]
    );
  });

  test('by voting method', () => {
    expectArrayMatch(
      store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByVotingMethod: true },
      }),
      Tabulation.SUPPORTED_VOTING_METHODS.map((votingMethod) => ({
        votingMethod,
      }))
    );
  });

  test('by precinct and ballot style', () => {
    expectArrayMatch(
      store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByBallotStyle: true, groupByPrecinct: true },
      }),
      getGroupedBallotStyles(election.ballotStyles).flatMap(
        (ballotStyleGroup) =>
          ballotStyleGroup.precincts.map((precinctId) => ({
            precinctId,
            ballotStyleGroupId: ballotStyleGroup.id,
          }))
      )
    );
  });

  test('by precinct and voting method', () => {
    expectArrayMatch(
      store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByVotingMethod: true, groupByPrecinct: true },
      }),
      election.precincts.flatMap((precinct) =>
        Tabulation.SUPPORTED_VOTING_METHODS.map((votingMethod) => ({
          precinctId: precinct.id,
          votingMethod,
        }))
      )
    );
  });

  test('by precinct + filter on precinct', () => {
    expectArrayMatch(
      store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByPrecinct: true },
        filter: {
          precinctIds: ['precinct-c1-w1-1'],
        },
      }),
      [
        {
          precinctId: 'precinct-c1-w1-1',
        },
      ]
    );
  });

  test('by precinct and ballot style + filter on party', () => {
    expectArrayMatch(
      store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByBallotStyle: true, groupByPrecinct: true },
        filter: {
          partyIds: ['0'],
        },
      }),
      getGroupedBallotStyles(election.ballotStyles)
        .filter((bs) => bs.partyId === '0')
        .flatMap((ballotStyle) =>
          ballotStyle.precincts.map((precinctId) => ({
            precinctId,
            ballotStyleGroupId: ballotStyle.id,
          }))
        )
    );
  });

  test('by precinct and ballot style + filter on ballot style', () => {
    expectArrayMatch(
      store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByBallotStyle: true, groupByPrecinct: true },
        filter: {
          ballotStyleGroupIds: ['m-c1-w1'] as BallotStyleGroupId[],
        },
      }),
      election.ballotStyles
        .filter((bs) => bs.id === 'm-c1-w1')
        .flatMap((ballotStyle) =>
          ballotStyle.precincts.map((precinctId) => ({
            precinctId,
            ballotStyleId: ballotStyle.id,
          }))
        )
    );
  });

  test('by precinct and voting method + filter on voting method', () => {
    expect(
      store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByPrecinct: true, groupByVotingMethod: true },
        filter: {
          votingMethods: ['absentee'],
        },
      })
    ).toEqual(
      election.precincts.map((precinct) => ({
        precinctId: precinct.id,
        votingMethod: 'absentee',
      }))
    );
  });

  test('by precinct + filter on polling place', () => {
    expect(
      store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByPrecinct: true },
        filter: { pollingPlaceIds: ['precinct-c2-polling-place'] },
      })
    ).toEqual([{ precinctId: 'precinct-c2' }]);
  });
});

describe('party grouping/filtering for closed primaries with nonpartisan ballots', () => {
  const MAMMAL_PARTY_ID = '0';
  const FISH_PARTY_ID = '1';

  const MAMMAL_GROUP_ID = '1M';
  const FISH_GROUP_ID = '2F';
  const NP_GROUP_ID = '1-NP';

  const MAMMAL_CONTEST_ID = 'zoo-council-mammal';
  const NP_CONTEST_ID = 'nonpartisan-council';

  function newClosedPrimary(): Election {
    const baseElection = electionTwoPartyPrimaryFixtures.readElection();
    const zooCouncil = find(
      baseElection.contests,
      (c): c is CandidateContest => c.id === MAMMAL_CONTEST_ID
    );

    const nonPartisanContest: CandidateContest = {
      ...zooCouncil,
      id: NP_CONTEST_ID,
      title: 'Nonpartisan Council',
      partyId: undefined,
      candidates: zooCouncil.candidates.map((c) => ({
        ...c,
        id: `np-${c.id}`,
      })),
    };

    const nonPartisanBallotStyle: BallotStyle = {
      ...assertDefined(baseElection.ballotStyles[0]),
      id: '1-NP',
      groupId: NP_GROUP_ID,
      partyId: undefined,
    };

    return {
      ...baseElection,
      ballotStyles: [...baseElection.ballotStyles, nonPartisanBallotStyle],
      contests: [...baseElection.contests, nonPartisanContest],
      primaryType: 'closed',
    };
  }

  function mockCvr(
    ballotStyleGroupId: string,
    votes: Tabulation.Votes,
    multiplier: number
  ): MockCastVoteRecordFile[number] {
    return {
      ballotStyleGroupId,
      batchId: 'batch-1',
      card: { type: 'bmd' },
      multiplier,
      precinctId: 'precinct-1',
      scannerId: 'scanner-1',
      votes,
      votingMethod: 'precinct',
    };
  }

  async function setUp(election: Election): Promise<{
    store: Store;
    electionId: Id;
    election: Election;
  }> {
    const store = Store.memoryStore(makeTemporaryDirectory());

    const electionDefinition = createElectionDefinition(election);
    const importResult = await store.importElectionPackage({
      packagePath: await writeTempElectionZip({
        electionDefinition,
        systemSettings,
      }),
    });

    const { electionId } = importResult.unsafeUnwrap();
    store.setCurrentElectionId(electionId);

    return { store, electionId, election: electionDefinition.election };
  }

  function addNonPartisanCvrs(p: { electionId: string; store: Store }) {
    addMockCvrFileToStore({
      electionId: p.electionId,
      store: p.store,
      mockCastVoteRecordFile: [
        mockCvr(MAMMAL_GROUP_ID, { [NP_CONTEST_ID]: ['write-in-0'] }, 2),
        mockCvr(NP_GROUP_ID, { [NP_CONTEST_ID]: ['write-in-0'] }, 3),
      ],
      pollingPlaceId: 'polling-place-1',
    });
  }

  function partyIdsByBallotStyle(
    items: Iterable<{
      ballotStyleGroupId?: string;
      partyId?: string | Tabulation.NoPartyId;
    }>
  ) {
    const result: Record<string, Array<string | Tabulation.NoPartyId>> = {};

    for (const { ballotStyleGroupId, partyId } of items) {
      const key = assertDefined(ballotStyleGroupId);
      result[key] ??= [];
      result[key].push(assertDefined(partyId));
    }

    return result;
  }

  const { NO_PARTY_ID } = Tabulation;

  test('getTabulationGroups() uses NO_PARTY_ID when not excluded by filters', async () => {
    const { store, election, electionId } = await setUp(newClosedPrimary());
    addNonPartisanCvrs({ electionId, store });

    function getGroups(partial: {
      groupBy?: Tabulation.GroupBy;
      filter?: Tabulation.Filter;
    }) {
      return store.getTabulationGroups({ election, electionId, ...partial });
    }

    expectArrayMatch(
      getGroups({
        groupBy: { groupByParty: true },
      }),
      [
        { partyId: MAMMAL_PARTY_ID },
        { partyId: FISH_PARTY_ID },
        { partyId: Tabulation.NO_PARTY_ID },
      ]
    );

    expectArrayMatch(
      getGroups({
        groupBy: { groupByParty: true, groupByBallotStyle: true },
      }),
      [
        { partyId: MAMMAL_PARTY_ID, ballotStyleGroupId: MAMMAL_GROUP_ID },
        { partyId: FISH_PARTY_ID, ballotStyleGroupId: FISH_GROUP_ID },
        { partyId: Tabulation.NO_PARTY_ID, ballotStyleGroupId: NP_GROUP_ID },
      ]
    );

    expectArrayMatch(
      getGroups({
        filter: { partyIds: [MAMMAL_PARTY_ID, NO_PARTY_ID] },
        groupBy: { groupByParty: true, groupByBallotStyle: true },
      }),
      [
        { partyId: MAMMAL_PARTY_ID, ballotStyleGroupId: MAMMAL_GROUP_ID },
        { partyId: NO_PARTY_ID, ballotStyleGroupId: NP_GROUP_ID },
      ]
    );

    expectArrayMatch(
      getGroups({
        filter: { partyIds: [NO_PARTY_ID] },
        groupBy: { groupByParty: true },
      }),
      [{ partyId: NO_PARTY_ID }]
    );

    expectArrayMatch(
      getGroups({
        filter: { partyIds: [MAMMAL_PARTY_ID] },
        groupBy: { groupByParty: true },
      }),
      [{ partyId: MAMMAL_PARTY_ID }]
    );
  });

  test('getCastVoteRecords() uses NO_PARTY_ID if not excluded by filters', async () => {
    const { store, election, electionId } = await setUp(newClosedPrimary());
    addNonPartisanCvrs({ electionId, store });

    function getCvrs(partial: { filter: Tabulation.Filter }) {
      return store.getCastVoteRecords({
        election,
        electionId,
        excludeWithheldBallots: false,
        ...partial,
      });
    }

    const nonFilteredCvrs = getCvrs({ filter: {} });
    expect(partyIdsByBallotStyle(nonFilteredCvrs)).toEqual({
      [MAMMAL_GROUP_ID]: [MAMMAL_PARTY_ID, MAMMAL_PARTY_ID],
      [NP_GROUP_ID]: [
        Tabulation.NO_PARTY_ID,
        Tabulation.NO_PARTY_ID,
        Tabulation.NO_PARTY_ID,
      ],
    });

    const mammalAndNoPartyCvrs = getCvrs({
      filter: { partyIds: [MAMMAL_PARTY_ID, NO_PARTY_ID] },
    });
    expect(partyIdsByBallotStyle(mammalAndNoPartyCvrs)).toEqual({
      [MAMMAL_GROUP_ID]: [MAMMAL_PARTY_ID, MAMMAL_PARTY_ID],
      [NP_GROUP_ID]: [NO_PARTY_ID, NO_PARTY_ID, NO_PARTY_ID],
    });

    const noPartyCvrs = getCvrs({
      filter: { partyIds: [NO_PARTY_ID] },
    });
    expect(partyIdsByBallotStyle(noPartyCvrs)).toEqual({
      [NP_GROUP_ID]: [NO_PARTY_ID, NO_PARTY_ID, NO_PARTY_ID],
    });

    const mammalCvrs = getCvrs({ filter: { partyIds: [MAMMAL_PARTY_ID] } });
    expect(partyIdsByBallotStyle(mammalCvrs)).toEqual({
      [MAMMAL_GROUP_ID]: [MAMMAL_PARTY_ID, MAMMAL_PARTY_ID],
    });
  });

  test('getCardTallies() uses NO_PARTY_ID when not excluded by filters', async () => {
    const { store, election, electionId } = await setUp(newClosedPrimary());
    addNonPartisanCvrs({ electionId, store });

    function getTallies(partial: {
      filter?: Admin.ReportingFilter;
      groupBy?: Tabulation.GroupBy;
    }) {
      return store.getCardTallies({ election, electionId, ...partial });
    }

    const nonFilteredTallies = getTallies({
      groupBy: { groupByParty: true, groupByBallotStyle: true },
    });
    expectArrayMatch(
      [...nonFilteredTallies],
      [
        expect.objectContaining({
          ballotStyleGroupId: MAMMAL_GROUP_ID,
          partyId: MAMMAL_PARTY_ID,
          tally: 2,
        }),
        expect.objectContaining({
          ballotStyleGroupId: NP_GROUP_ID,
          partyId: Tabulation.NO_PARTY_ID,
          tally: 3,
        }),
      ]
    );

    const noPartyTallies = getTallies({
      filter: { partyIds: [NO_PARTY_ID] },
      groupBy: { groupByParty: true, groupByBallotStyle: true },
    });
    expectArrayMatch(
      [...noPartyTallies],
      [
        expect.objectContaining({
          ballotStyleGroupId: NP_GROUP_ID,
          partyId: NO_PARTY_ID,
          tally: 3,
        }),
      ]
    );

    const mammalTallies = getTallies({
      filter: { partyIds: [MAMMAL_PARTY_ID] },
      groupBy: { groupByParty: true, groupByBallotStyle: true },
    });
    expectArrayMatch(
      [...mammalTallies],
      [
        expect.objectContaining({
          ballotStyleGroupId: MAMMAL_GROUP_ID,
          partyId: MAMMAL_PARTY_ID,
          tally: 2,
        }),
      ]
    );
  });

  test('getWriteInsForTallies() uses NO_PARTY_ID when not excluded by filters', async () => {
    const { store, election, electionId } = await setUp(newClosedPrimary());
    addNonPartisanCvrs({ electionId, store });

    function getTallies(partial: {
      filter?: Admin.ReportingFilter;
      groupBy?: Tabulation.GroupBy;
    }) {
      return store.getWriteInsForTallies({
        election,
        electionId,
        excludeWithheldBallots: false,
        ...partial,
      });
    }

    const nonFilteredWriteIns = getTallies({
      groupBy: { groupByParty: true, groupByBallotStyle: true },
    });
    expect(partyIdsByBallotStyle(nonFilteredWriteIns)).toEqual({
      [MAMMAL_GROUP_ID]: [MAMMAL_PARTY_ID, MAMMAL_PARTY_ID],
      [NP_GROUP_ID]: [
        Tabulation.NO_PARTY_ID,
        Tabulation.NO_PARTY_ID,
        Tabulation.NO_PARTY_ID,
      ],
    });

    const noPartyWriteIns = getTallies({
      filter: { partyIds: [NO_PARTY_ID] },
      groupBy: { groupByParty: true, groupByBallotStyle: true },
    });
    expect(partyIdsByBallotStyle(noPartyWriteIns)).toEqual({
      [NP_GROUP_ID]: [NO_PARTY_ID, NO_PARTY_ID, NO_PARTY_ID],
    });

    const mammalWriteIns = getTallies({
      filter: { partyIds: [MAMMAL_PARTY_ID] },
      groupBy: { groupByParty: true, groupByBallotStyle: true },
    });
    expect(partyIdsByBallotStyle(mammalWriteIns)).toEqual({
      [MAMMAL_GROUP_ID]: [MAMMAL_PARTY_ID, MAMMAL_PARTY_ID],
    });
  });

  test('getManualResults() supports NO_PARTY_ID filter', async () => {
    const { store, election, electionId } = await setUp(newClosedPrimary());

    for (const [ballotStyleGroupId, ballotCount] of [
      [MAMMAL_GROUP_ID, 5],
      [FISH_GROUP_ID, 6],
      [NP_GROUP_ID, 7],
    ] as const) {
      store.setManualResults({
        electionId,
        precinctId: 'precinct-1',
        ballotStyleGroupId,
        votingMethod: 'precinct',
        manualResults: { ballotCount, contestResults: {} },
      });
    }

    function getBallotCounts(filter: Tabulation.Filter) {
      return store
        .getManualResults({ election, electionId, filter })
        .map((r) => [r.ballotStyleGroupId, r.manualResults.ballotCount]);
    }

    expectArrayMatch(getBallotCounts({ partyIds: [NO_PARTY_ID] }), [
      [NP_GROUP_ID, 7],
    ]);

    expectArrayMatch(
      getBallotCounts({ partyIds: [FISH_PARTY_ID, NO_PARTY_ID] }),
      [
        [FISH_GROUP_ID, 6],
        [NP_GROUP_ID, 7],
      ]
    );

    expectArrayMatch(getBallotCounts({ partyIds: [MAMMAL_PARTY_ID] }), [
      [MAMMAL_GROUP_ID, 5],
    ]);
  });

  test('getFilteredContests() supports NO_PARTY_ID filter', async () => {
    const { store, election, electionId } = await setUp(newClosedPrimary());
    const npBallotStyle = find(
      election.ballotStyles,
      (bs) => bs.groupId === NP_GROUP_ID
    );
    const mammalBallotStyle = find(
      election.ballotStyles,
      (bs) => bs.groupId === MAMMAL_GROUP_ID
    );

    const mammalAndNoPartyContests = store.getFilteredContests({
      election,
      electionId,
      filter: { partyIds: [MAMMAL_PARTY_ID, NO_PARTY_ID] },
    });
    expectArrayMatch(mammalAndNoPartyContests, [
      ...new Set(
        [
          ...getContests({ ballotStyle: mammalBallotStyle, election }),
          ...getContests({ ballotStyle: npBallotStyle, election }),
        ].map((c) => c.id)
      ),
    ]);

    const noPartyContests = store.getFilteredContests({
      election,
      electionId,
      filter: { partyIds: [NO_PARTY_ID] },
    });
    expectArrayMatch(
      noPartyContests,
      getContests({ ballotStyle: npBallotStyle, election }).map((c) => c.id)
    );
  });

  describe('rejects NO_PARTY_ID filter for non-closed-primary elections', () => {
    const noPartyFilter: Tabulation.Filter = {
      partyIds: [Tabulation.NO_PARTY_ID],
    };
    const expectedError =
      '"No Party" filter is only supported for closed primaries';

    async function setUpGeneral() {
      return setUp(electionFamousNames2021Fixtures.readElection());
    }

    test('for getTabulationGroups()', async () => {
      const { store, election, electionId } = await setUpGeneral();
      expect(() =>
        store.getTabulationGroups({
          election,
          electionId,
          filter: noPartyFilter,
        })
      ).toThrow(expectedError);
    });

    test('for getFilteredContests()', async () => {
      const { store, election, electionId } = await setUpGeneral();
      expect(() =>
        store.getFilteredContests({
          election,
          electionId,
          filter: noPartyFilter,
        })
      ).toThrow(expectedError);
    });

    test('for getCastVoteRecords()', async () => {
      const { store, election, electionId } = await setUpGeneral();
      expect(() => [
        ...store.getCastVoteRecords({
          election,
          electionId,
          excludeWithheldBallots: false,
          filter: noPartyFilter,
        }),
      ]).toThrow(expectedError);
    });

    test('for getManualResults()', async () => {
      const { store, election, electionId } = await setUpGeneral();
      expect(() =>
        store.getManualResults({ election, electionId, filter: noPartyFilter })
      ).toThrow(expectedError);
    });
  });

  test('getFilteredContests() includes all contests for general elections', async () => {
    const { store, election, electionId } = await setUp(
      electionFamousNames2021Fixtures.readElection()
    );

    expectArrayMatch(
      store.getFilteredContests({ election, electionId }),
      election.contests.map((c) => c.id)
    );
  });

  describe('omits NO_PARTY_ID group when there are no nonpartisan ballot styles', () => {
    async function setUpWithPartisanOnlyBallots() {
      const baseElection = electionTwoPartyPrimaryFixtures.readElection();
      const ctx = await setUp(baseElection);

      addMockCvrFileToStore({
        electionId: ctx.electionId,
        store: ctx.store,
        mockCastVoteRecordFile: [
          mockCvr(MAMMAL_GROUP_ID, { [MAMMAL_CONTEST_ID]: ['write-in-0'] }, 2),
          mockCvr(FISH_GROUP_ID, { [MAMMAL_CONTEST_ID]: ['write-in-0'] }, 1),
        ],
        pollingPlaceId: 'polling-place-1',
      });

      return ctx;
    }

    test('for getTabulationGroups()', async () => {
      const ctx = await setUpWithPartisanOnlyBallots();
      const { election, electionId, store } = ctx;

      const tabulationGroups = store.getTabulationGroups({
        electionId,
        election,
        groupBy: { groupByParty: true, groupByBallotStyle: true },
      });
      expectArrayMatch(tabulationGroups, [
        { partyId: MAMMAL_PARTY_ID, ballotStyleGroupId: MAMMAL_GROUP_ID },
        { partyId: FISH_PARTY_ID, ballotStyleGroupId: FISH_GROUP_ID },
      ]);
    });

    test('for getCastVoteRecords()', async () => {
      const ctx = await setUpWithPartisanOnlyBallots();
      const { election, electionId, store } = ctx;

      const ballotParties = partyIdsByBallotStyle(
        store.getCastVoteRecords({
          electionId,
          election,
          filter: {},
          excludeWithheldBallots: false,
        })
      );
      expect(ballotParties).toEqual({
        [MAMMAL_GROUP_ID]: [MAMMAL_PARTY_ID, MAMMAL_PARTY_ID],
        [FISH_GROUP_ID]: [FISH_PARTY_ID],
      });
    });

    test('for getCardTallies()', async () => {
      const ctx = await setUpWithPartisanOnlyBallots();
      const { election, electionId, store } = ctx;

      const cardTallies = store.getCardTallies({
        electionId,
        election,
        groupBy: { groupByParty: true, groupByBallotStyle: true },
      });
      expectArrayMatch(
        [...cardTallies],
        [
          expect.objectContaining({
            ballotStyleGroupId: MAMMAL_GROUP_ID,
            partyId: MAMMAL_PARTY_ID,
            tally: 2,
          }),
          expect.objectContaining({
            ballotStyleGroupId: FISH_GROUP_ID,
            partyId: FISH_PARTY_ID,
            tally: 1,
          }),
        ]
      );
    });

    test('for getWriteInsForTallies()', async () => {
      const ctx = await setUpWithPartisanOnlyBallots();
      const { election, electionId, store } = ctx;

      const writeIns = store.getWriteInsForTallies({
        electionId,
        election,
        groupBy: { groupByParty: true, groupByBallotStyle: true },
        excludeWithheldBallots: false,
      });
      expect(partyIdsByBallotStyle(writeIns)).toEqual({
        [MAMMAL_GROUP_ID]: [MAMMAL_PARTY_ID, MAMMAL_PARTY_ID],
        [FISH_GROUP_ID]: [FISH_PARTY_ID],
      });
    });
  });
});

describe('getFilteredContests', () => {
  let store: Store;
  let electionId: Id;
  let election: Election;

  beforeAll(async () => {
    store = Store.memoryStore(makeTemporaryDirectory());

    const electionDefinition =
      electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
    electionId = (
      await store.importElectionPackage({
        packagePath: await writeTempElectionZip({
          electionDefinition,
          systemSettings,
        }),
      })
    ).unsafeUnwrap().electionId;
    election = electionPrimaryPrecinctSplitsFixtures.readElection();
  });

  test('no filter', () => {
    expectArrayMatch(
      store.getFilteredContests({ election, electionId }),
      election.contests.map((c) => c.id)
    );
  });

  test('precinct filter', () => {
    expectArrayMatch(
      store.getFilteredContests({
        election,
        electionId,
        filter: {
          precinctIds: ['precinct-c1-w2'],
        },
      }),
      [
        'county-leader-mammal',
        'county-leader-fish',
        'congressional-1-mammal',
        'congressional-1-fish',
        'water-2-fishing',
      ]
    );
  });

  test('polling place filter', () => {
    expectArrayMatch(
      store.getFilteredContests({
        election,
        electionId,
        filter: {
          pollingPlaceIds: ['precinct-c1-w2-polling-place'],
        },
      }),
      [
        'county-leader-mammal',
        'county-leader-fish',
        'congressional-1-mammal',
        'congressional-1-fish',
        'water-2-fishing',
      ]
    );
  });

  test('ballot style filter', () => {
    expectArrayMatch(
      store.getFilteredContests({
        election,
        electionId,
        filter: {
          ballotStyleGroupIds: ['1-Ma'] as BallotStyleGroupId[],
        },
      }),
      ['county-leader-mammal', 'congressional-1-mammal', 'water-1-fishing']
    );
  });

  test('party filter', () => {
    expectArrayMatch(
      store.getFilteredContests({
        election,
        electionId,
        filter: {
          partyIds: ['0'],
        },
      }),
      [
        'county-leader-mammal',
        'congressional-1-mammal',
        'congressional-2-mammal',
        'water-1-fishing',
        'water-2-fishing',
      ]
    );
  });

  test('impossible cross-filter, no matches', () => {
    expectArrayMatch(
      store.getFilteredContests({
        election,
        electionId,
        filter: {
          partyIds: ['0'],
          ballotStyleGroupIds: ['1-F'] as BallotStyleGroupId[],
        },
      }),
      []
    );
  });

  test('party + ballot style cross-filter', () => {
    expectArrayMatch(
      store.getFilteredContests({
        election,
        electionId,
        filter: {
          partyIds: ['1'],
          ballotStyleGroupIds: ['1-F'] as BallotStyleGroupId[],
        },
      }),
      ['water-1-fishing', 'congressional-1-fish', 'county-leader-fish']
    );
  });

  test('party + precinct cross-filter', () => {
    expectArrayMatch(
      store.getFilteredContests({
        election,
        electionId,
        filter: {
          partyIds: ['1'],
          precinctIds: ['precinct-c1-w1-1'],
        },
      }),
      ['water-1-fishing', 'congressional-1-fish', 'county-leader-fish']
    );
  });
});

describe('machine ballot adjudication assignments', () => {
  let store: Store;
  let electionId: Id;

  function addCvrWithWriteIn(
    ballotStyleGroupId = '1M' as BallotStyleGroupId
  ): string {
    const cvrIds = addMockCvrFileToStore({
      electionId,
      store,
      mockCastVoteRecordFile: [
        {
          ballotStyleGroupId,
          batchId: 'batch-1',
          scannerId: 'scanner-1',
          precinctId: 'precinct-1',
          votingMethod: 'precinct',
          votes: { 'zoo-council-mammal': ['write-in-0'] },
          card: { type: 'bmd' },
        },
      ],
      pollingPlaceId: 'polling-place-1',
    });
    return assertDefined(cvrIds[0]);
  }

  // Wraps the unified claimAndLoadBallotData "find next" path and returns just
  // the claimed cvrId, mirroring the pre-refactor claimBallotForClient.
  function claimNextForClient(
    machineId: string,
    afterCvrId?: string
  ): string | undefined {
    return store
      .claimAndLoadBallotData({ electionId, machineId, afterCvrId })
      .unsafeUnwrap()?.cvrId;
  }

  beforeEach(async () => {
    store = Store.memoryStore(makeTemporaryDirectory());
    const electionDefinition =
      electionTwoPartyPrimaryFixtures.readElectionDefinition();
    electionId = (
      await store.importElectionPackage({
        packagePath: await writeTempElectionZip({
          electionDefinition,
          systemSettings,
        }),
      })
    ).unsafeUnwrap().electionId;
    store.setCurrentElectionId(electionId);
  });

  test('claims the next unadjudicated CVR and skips already-claimed', () => {
    const cvr1 = addCvrWithWriteIn();
    const cvr2 = addCvrWithWriteIn();

    const first = claimNextForClient('client-001');
    expect([cvr1, cvr2]).toContain(first);

    const second = claimNextForClient('client-002');
    expect([cvr1, cvr2]).toContain(second);
    expect(second).not.toEqual(first);

    expect(claimNextForClient('client-003')).toBeUndefined();
  });

  test('released ballot can be re-claimed', () => {
    const cvr1 = addCvrWithWriteIn();
    expect(claimNextForClient('client-001')).toEqual(cvr1);

    store.releaseBallotClaim({ electionId, cvrId: cvr1 });

    expect(claimNextForClient('client-002')).toEqual(cvr1);
  });

  test('no-cursor claim is idempotent — returns the existing claim', () => {
    const cvr1 = addCvrWithWriteIn();
    const cvr2 = addCvrWithWriteIn();

    const first = claimNextForClient('client-001');
    expect([cvr1, cvr2]).toContain(first);

    // Calling again with no cursor returns the same ballot rather than
    // grabbing a second one.
    expect(claimNextForClient('client-001')).toEqual(first);

    // The machine still holds exactly that one claim, so another machine can
    // still take the other ballot.
    const second = claimNextForClient('client-002');
    expect([cvr1, cvr2]).toContain(second);
    expect(second).not.toEqual(first);
  });

  test('claiming a specific cvrId held by another machine returns claim-failed', () => {
    const cvr1 = addCvrWithWriteIn();
    expect(claimNextForClient('client-001')).toEqual(cvr1);

    // A different machine asking for that exact cvrId is rejected.
    const result = store.claimAndLoadBallotData({
      electionId,
      machineId: 'client-002',
      cvrId: cvr1,
    });
    expect(result.err()).toEqual({ type: 'claim-failed' });
  });

  test('completed ballot cannot be re-claimed', () => {
    const cvr1 = addCvrWithWriteIn();
    const cvr2 = addCvrWithWriteIn();
    const first = claimNextForClient('client-001');
    expect([cvr1, cvr2]).toContain(first);

    store.completeBallotClaim({
      electionId,
      cvrId: first!,
      machineId: 'client-001',
    });

    // A completed claim is no longer an active claim
    expect(
      store.hasBallotClaim({
        electionId,
        cvrId: assertDefined(first),
        machineId: 'client-001',
      })
    ).toEqual(false);

    const second = claimNextForClient('client-002');
    expect([cvr1, cvr2]).toContain(second);
    expect(second).not.toEqual(first);
  });

  test('setCvrAdjudicated completes claim when machineId provided', () => {
    const cvr1 = addCvrWithWriteIn();
    claimNextForClient('client-001');
    store.setCvrAdjudicated({ cvrId: cvr1, machineId: 'client-001' });

    // Claim should be completed — CVR is no longer claimable
    expect(claimNextForClient('client-002')).toBeUndefined();
  });

  test('setCvrAdjudicated skips claim completion when machineId omitted', () => {
    const cvr1 = addCvrWithWriteIn();
    claimNextForClient('client-001');
    store.setCvrAdjudicated({ cvrId: cvr1 });

    // Claim should still be active (not completed) because no machineId
    // But the CVR is resolved so it won't appear in the queue
    expect(
      store.hasBallotClaim({
        electionId,
        cvrId: cvr1,
        machineId: 'client-001',
      })
    ).toEqual(true);
  });

  test('releaseAllClaimsForMachine only releases that machines claims', () => {
    addCvrWithWriteIn();
    addCvrWithWriteIn();
    const claimed1 = claimNextForClient('client-001');
    claimNextForClient('client-002');

    store.releaseAllClaimsForMachine({ electionId, machineId: 'client-001' });

    expect(claimNextForClient('client-003')).toEqual(claimed1);
    expect(claimNextForClient('client-004')).toBeUndefined();
  });

  test('releaseAllActiveClaims releases all claimed ballots', () => {
    const cvr1 = addCvrWithWriteIn();
    const cvr2 = addCvrWithWriteIn();
    expect([cvr1, cvr2]).toContain(claimNextForClient('client-001'));
    expect([cvr1, cvr2]).toContain(claimNextForClient('client-002'));

    store.releaseAllActiveClaims({ electionId });

    expect([cvr1, cvr2]).toContain(claimNextForClient('client-003'));
    expect([cvr1, cvr2]).toContain(claimNextForClient('client-004'));
  });

  test('afterCvrId cursor advances and wraps around the end of the queue', () => {
    const cvr1 = addCvrWithWriteIn();
    const cvr2 = addCvrWithWriteIn();

    // Discover the canonical queue order, then release so both are claimable.
    const first = claimNextForClient('client-001');
    expect([cvr1, cvr2]).toContain(first);
    store.releaseAllActiveClaims({ electionId });
    const second = first === cvr1 ? cvr2 : cvr1;

    // Claiming after the first ballot returns the second.
    expect(claimNextForClient('client-002', first)).toEqual(second);

    // After the last ballot, the search wraps back to the still-unclaimed
    // first ballot (client-002 still holds `second`).
    expect(claimNextForClient('client-003', second)).toEqual(first);
  });

  test('cleanupStaleMachines releases claims for stale machines', () => {
    addCvrWithWriteIn();
    addCvrWithWriteIn();

    store.setNetworkedMachineStatus(
      'client-001',
      'admin-client',
      Admin.ClientMachineStatus.Active
    );
    const claimed = claimNextForClient('client-001');

    vi.setSystemTime(Date.now() + STALE_MACHINE_THRESHOLD_MS + 1);
    store.cleanupStaleMachines();

    vi.useRealTimers();
    expect(claimNextForClient('client-002')).toEqual(claimed);
  });

  test('cleanupStaleMachines leaves fresh machines claims intact', () => {
    addCvrWithWriteIn();
    addCvrWithWriteIn();

    store.setNetworkedMachineStatus(
      'client-001',
      'admin-client',
      Admin.ClientMachineStatus.Active
    );
    store.setNetworkedMachineStatus(
      'client-002',
      'admin-client',
      Admin.ClientMachineStatus.Active
    );
    const staleClaim = claimNextForClient('client-001');
    const freshClaim = assertDefined(claimNextForClient('client-002'));

    vi.setSystemTime(Date.now() + STALE_MACHINE_THRESHOLD_MS + 1);
    // client-002 heartbeats again, so only client-001 is stale
    store.setNetworkedMachineStatus(
      'client-002',
      'admin-client',
      Admin.ClientMachineStatus.Active
    );
    store.cleanupStaleMachines();

    vi.useRealTimers();
    // Only the stale machine's ballot is claimable again
    expect(claimNextForClient('client-003')).toEqual(staleClaim);
    expect(claimNextForClient('client-004')).toBeUndefined();
    expect(
      store.hasBallotClaim({
        electionId,
        cvrId: freshClaim,
        machineId: 'client-002',
      })
    ).toEqual(true);
  });

  test('disabling client adjudication releases all active claims', () => {
    addCvrWithWriteIn();
    addCvrWithWriteIn();
    claimNextForClient('client-001');
    claimNextForClient('client-002');

    store.setIsClientAdjudicationEnabled(false);

    expect(claimNextForClient('client-003')).toBeDefined();
  });

  test('host queue includes claimed CVRs for stable display', () => {
    const cvr1 = addCvrWithWriteIn();
    const cvr2 = addCvrWithWriteIn();
    const claimed = claimNextForClient('client-001');
    expect([cvr1, cvr2]).toContain(claimed);

    const queue = store.getBallotAdjudicationQueue({ electionId });
    expect(queue).toContain(cvr1);
    expect(queue).toContain(cvr2);

    const next = store.getNextCvrIdForBallotAdjudication({
      electionId,
      machineId: 'host-001',
    });
    expect([cvr1, cvr2]).toContain(next);
    expect(next).not.toEqual(claimed);
  });

  test('escalated ballots are excluded from client claims and surfaced in the escalated queue', () => {
    const cvr1 = addCvrWithWriteIn();
    const cvr2 = addCvrWithWriteIn();

    expect(store.getBallotAdjudicationQueueMetadata({ electionId })).toEqual({
      totalTally: 2,
      pendingTally: 2,
      escalatedPendingTally: 0,
    });
    expect(
      store.getBallotAdjudicationQueue({ electionId, escalatedOnly: true })
    ).toEqual([]);
    expect(
      store.getBallotAdjudicationData({ electionId, cvrId: cvr1 }).isEscalated
    ).toEqual(false);

    store.escalateCvrBallot({ electionId, cvrId: cvr1 });

    expect(
      store.getBallotAdjudicationData({ electionId, cvrId: cvr1 }).isEscalated
    ).toEqual(true);
    expect(store.getBallotAdjudicationQueueMetadata({ electionId })).toEqual({
      totalTally: 2,
      pendingTally: 2,
      escalatedPendingTally: 1,
    });
    expect(
      [...store.getBallotAdjudicationQueue({ electionId })].sort()
    ).toEqual([cvr1, cvr2].sort());
    expect(
      store.getBallotAdjudicationQueue({ electionId, escalatedOnly: true })
    ).toEqual([cvr1]);

    expect([cvr1, cvr2]).toContain(
      store.getNextCvrIdForBallotAdjudication({
        electionId,
        machineId: 'host-001',
      })
    );
    expect(
      store.getNextCvrIdForBallotAdjudication({
        electionId,
        machineId: 'host-001',
        escalatedBallotFilter: 'only',
      })
    ).toEqual(cvr1);
    expect(
      store.getNextCvrIdForBallotAdjudication({
        electionId,
        machineId: 'client-001',
        escalatedBallotFilter: 'exclude',
      })
    ).toEqual(cvr2);
    expect(
      store
        .claimAndLoadBallotData({
          electionId,
          machineId: 'client-001',
          escalatedBallotFilter: 'exclude',
        })
        .unsafeUnwrap()?.cvrId
    ).toEqual(cvr2);
    expect(
      store
        .claimAndLoadBallotData({
          electionId,
          machineId: 'client-002',
          escalatedBallotFilter: 'exclude',
        })
        .unsafeUnwrap()
    ).toBeUndefined();

    store.setCvrAdjudicated({ cvrId: cvr1, machineId: 'host-001' });
    expect(store.getBallotAdjudicationQueueMetadata({ electionId })).toEqual({
      totalTally: 2,
      pendingTally: 1,
      escalatedPendingTally: 0,
    });
    expect(
      store.getBallotAdjudicationQueue({ electionId, escalatedOnly: true })
    ).toEqual([]);
    expect(
      store.getNextCvrIdForBallotAdjudication({
        electionId,
        machineId: 'host-001',
        escalatedBallotFilter: 'only',
      })
    ).toBeUndefined();
    expect(
      store.getBallotAdjudicationData({ electionId, cvrId: cvr1 }).isEscalated
    ).toEqual(true);
  });

  test('claimBallotForAdjudication claims a specific CVR for the host', () => {
    const cvr1 = addCvrWithWriteIn();
    addCvrWithWriteIn();

    store.claimBallotForAdjudication({
      electionId,
      cvrId: cvr1,
      machineId: 'host-001',
    });

    const clientClaim = claimNextForClient('client-001');
    expect(clientClaim).not.toEqual(cvr1);

    // Duplicate claim by same machine is idempotent
    expect(
      store.claimBallotForAdjudication({
        electionId,
        cvrId: cvr1,
        machineId: 'host-001',
      })
    ).toEqual(true);

    // Different machine trying to claim the same ballot fails
    expect(
      store.claimBallotForAdjudication({
        electionId,
        cvrId: cvr1,
        machineId: 'host-002',
      })
    ).toEqual(false);
  });

  test('getMachines returns Adjudicating status for machines with active claims', () => {
    addCvrWithWriteIn();

    store.setNetworkedMachineStatus(
      'client-001',
      'admin-client',
      Admin.ClientMachineStatus.Active
    );
    store.setNetworkedMachineStatus(
      'client-002',
      'admin-client',
      Admin.ClientMachineStatus.Active
    );

    let machines = store.getMachines();
    expect(machines.find((m) => m.machineId === 'client-001')?.status).toEqual(
      Admin.ClientMachineStatus.Active
    );
    expect(machines.find((m) => m.machineId === 'client-002')?.status).toEqual(
      Admin.ClientMachineStatus.Active
    );

    claimNextForClient('client-001');

    machines = store.getMachines();
    expect(machines.find((m) => m.machineId === 'client-001')?.status).toEqual(
      Admin.ClientMachineStatus.Adjudicating
    );
    expect(machines.find((m) => m.machineId === 'client-002')?.status).toEqual(
      Admin.ClientMachineStatus.Active
    );

    store.releaseAllClaimsForMachine({
      electionId,
      machineId: 'client-001',
    });
    machines = store.getMachines();
    expect(machines.find((m) => m.machineId === 'client-001')?.status).toEqual(
      Admin.ClientMachineStatus.Active
    );
  });
});

test('getBallotAdjudicationData uses DB candidate orderings', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());

  const fixtures = electionFamousNames2021Fixtures;
  const { ballotPositions, election } = toSplitFileElection(
    fixtures.readElection()
  );
  const electionData = Buffer.from(JSON.stringify(election));
  const ballotStyle = assertDefined(election.ballotStyles[0]);

  const settings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    splitElectionDefinition: true,
  };

  const contest = find(
    getContests({ ballotStyle, election }),
    (c): c is CandidateContest => c.type === 'candidate' && c.allowWriteIns
  );

  const reversedCandidates = contest.candidates.toReversed();
  const orderings: CandidateOrderings = {
    [contest.id]: reversedCandidates,
  };

  const importResult = await store.importElectionPackage({
    packagePath: await writeTempElectionZip({
      ballotPositions,
      candidateOrderings: [
        { ballotStyleGroupId: ballotStyle.groupId, orderings },
      ],
      electionDefinition: {
        ballotHash: 'unused',
        election: 'unused' as unknown as Election,
        electionData,
      },
      systemSettings: settings,
    }),
  });
  const { electionId } = importResult.unsafeUnwrap();

  const [cvrId] = addMockCvrFileToStore({
    electionId,
    store,
    mockCastVoteRecordFile: [
      {
        ballotStyleGroupId: ballotStyle.id,
        batchId: 'batch-1',
        scannerId: 'scanner-1',
        precinctId: assertDefined(ballotStyle.precincts[0]),
        votingMethod: 'precinct',
        votes: { [contest.id]: [assertDefined(contest.candidates[0]).id] },
        card: { type: 'bmd' },
      },
    ],
    pollingPlaceId: 'polling-place-1',
  });

  const res = store.getBallotAdjudicationData({
    electionId,
    cvrId: assertDefined(cvrId),
  });

  const match = find(res.contests, (c) => c.contestId === contest.id);

  expect(match.options.map((o) => o.definition.id)).toEqual([
    ...reversedCandidates.map((c) => c.id),
    ...Array.from({ length: contest.seats }, (_, i) => `write-in-${i}`),
  ]);
});

describe('deleteCvrFile', () => {
  const fixtures = electionTwoPartyPrimaryFixtures;
  const electionDef = fixtures.readElectionDefinition();
  const electionDefId = electionDef.election.id;

  const { election } = electionDef;
  const ballotStyle = assertDefined(election.ballotStyles[0]);
  const precinctId = assertDefined(ballotStyle.precincts[0]);
  const scannerId = 'scanner-1';

  test('is no-op if no matching file found', async () => {
    const { store, electionId } = await newStore();
    const res = store.deleteCvrFile({ electionId, fileId: 'missing' });
    expect(res).toBeUndefined();
  });

  test('is no-op for mismatched election ID', async () => {
    const { store, electionId } = await newStore();

    addMockCvrFileToStore({
      electionId,
      exportedTimestamp: new Date('2021-01-01'),
      mockCastVoteRecordFile: [mockCvr({ batchId: '1', votes: {} })],
      pollingPlaceId: 'polling-place-1',
      store,
    });

    const [file] = store.getCvrFiles(electionId);
    assert(file);

    const res = store.deleteCvrFile({ electionId: 'invalid', fileId: file.id });
    expect(res).toBeUndefined();
  });

  test('preserves CVRs shared with other files', async () => {
    const { store, electionId } = await newStore();

    const contest = find(
      election.contests,
      (c): c is CandidateContest => c.type === 'candidate' && c.allowWriteIns
    );

    const batch1 = mockBatch({ electionId, batchId: '1', label: 'Batch 1' });
    const batch2 = mockBatch({ electionId, batchId: '2', label: 'Batch 2' });
    const batch3 = mockBatch({ electionId, batchId: '3', label: 'Batch 3' });

    const writeInOptionId1 = 'write-in-from-batch-1';
    const writeInOptionId2 = 'write-in-from-batch-3';
    const writeInOptionId3 = 'write-in-from-batch-2';

    const writeInName1 = 'WRITE-IN 1';

    const [cvrId1a, cvrId1b] = addMockCvrFileToStore({
      electionId,
      exportedTimestamp: new Date('2021-01-01'),
      mockCastVoteRecordFile: [
        mockCvr({
          batchId: batch1.batchId,
          votes: { [contest.id]: [assertDefined(contest.candidates[0]).id] },
        }),
        mockCvr({
          batchId: batch2.batchId,
          votes: { [contest.id]: [assertDefined(contest.candidates[1]).id] },
        }),
      ],
      pollingPlaceId: 'polling-place-1',
      store,
    });

    const [cvrId2a, cvrId2b] = addMockCvrFileToStore({
      electionId,
      exportedTimestamp: new Date('2021-01-02'),
      mockCastVoteRecordFile: [
        mockCvr({
          batchId: batch2.batchId, // Duplicates batch2 in the first import.
          votes: { [contest.id]: [assertDefined(contest.candidates[1]).id] },
        }),
        mockCvr({
          batchId: batch3.batchId,
          votes: { [contest.id]: [assertDefined(contest.candidates[2]).id] },
        }),
      ],
      pollingPlaceId: 'polling-place-1',
      store,
    });

    assert(!!cvrId1a && !!cvrId1b && !!cvrId2a && !!cvrId2b);

    addBallotImages(store, cvrId1a);
    addBallotImages(store, cvrId1b);
    expect(cvrId2a).toEqual(cvrId1b); // Duplicate CVR already has images.
    addBallotImages(store, cvrId2b);

    const writeInIds: Id[] = [];
    for (const [cvrId, writeInId] of [
      [cvrId1a, writeInOptionId1],
      [cvrId1b, writeInOptionId2],
      [cvrId2b, writeInOptionId3],
    ]) {
      const id = store.addWriteIn({
        castVoteRecordId: assertDefined(cvrId),
        optionId: assertDefined(writeInId),

        contestId: contest.id,
        electionId,
        isUndetected: false,
      });
      writeInIds.push(id);
    }

    const { id: writeInCandidateId } = store.addWriteInCandidate({
      contestId: contest.id,
      electionId,
      name: writeInName1,
    });
    store.setWriteInRecordUnofficialCandidate({
      candidateId: writeInCandidateId,
      type: 'write-in-candidate',
      writeInId: assertDefined(writeInIds[0]),
    });

    expect(store.getScannerBatches(electionId)).toEqual([
      batch1,
      batch2,
      batch3,
    ]);

    const files = store.getCvrFiles(electionId);
    expect(files).toHaveLength(2);

    const [file2, file1] = files; // Results ordered most recent first.
    assert(!!file1 && !!file2);

    expectCvr(store, { electionId, cvrId: cvrId1a });
    expectCvr(store, { electionId, cvrId: cvrId1b });
    expectCvr(store, { electionId, cvrId: cvrId2a });
    expectCvr(store, { electionId, cvrId: cvrId2b });

    expectBallotImages(store, { cvrId: cvrId1a });
    expectBallotImages(store, { cvrId: cvrId1b });
    expectBallotImages(store, { cvrId: cvrId2a });
    expectBallotImages(store, { cvrId: cvrId2b });

    expectWriteIns(store, {
      electionId,
      optionIds: [writeInOptionId1, writeInOptionId2, writeInOptionId3],
    });

    expectWriteInCandidates(store, { electionId, names: [writeInName1] });

    const res = store.deleteCvrFile({ electionId, fileId: file1.id });
    expect(res).toEqual({
      filename: expect.any(String),
      batchIds: [batch1.batchId], // `batch2` is shared with remaining CVR file.
    });

    // batch2 is preserved because it still has a CVR shared with file2.
    expect(store.getScannerBatches(electionId)).toEqual([batch2, batch3]);

    expectNoCvr(store, { electionId, cvrId: cvrId1a });
    expectCvr(store, { electionId, cvrId: cvrId1b });
    expectCvr(store, { electionId, cvrId: cvrId2a });
    expectCvr(store, { electionId, cvrId: cvrId2b });

    expectNoBallotImages(store, { cvrId: cvrId1a });
    expectBallotImages(store, { cvrId: cvrId1b });
    expectBallotImages(store, { cvrId: cvrId2a });

    expectWriteIns(store, {
      electionId,
      optionIds: [writeInOptionId2, writeInOptionId3],
    });

    // The sole write-in candidate was linked to a write-in from the deleted CVR
    // import (writeInOptionId1).
    expectWriteInCandidates(store, { electionId, names: [] });
  });

  test('preserves qualified write-ins', async () => {
    const settings: SystemSettings = {
      ...DEFAULT_SYSTEM_SETTINGS,
      areWriteInCandidatesQualified: true,
    };

    const { store, electionId } = await newStore(settings);

    const contest = find(
      election.contests,
      (c): c is CandidateContest => c.type === 'candidate' && c.allowWriteIns
    );

    const batch = mockBatch({ electionId, batchId: '1', label: 'Batch 1' });
    const writeInOptionId = 'write-in-from-batch-1';
    const writeInName = 'WRITE-IN 1';

    const [cvrId1a] = addMockCvrFileToStore({
      electionId,
      exportedTimestamp: new Date('2021-01-01'),
      mockCastVoteRecordFile: [
        mockCvr({
          batchId: batch.batchId,
          votes: { [contest.id]: [assertDefined(contest.candidates[0]).id] },
        }),
      ],
      pollingPlaceId: 'polling-place-1',
      store,
    });

    assert(!!cvrId1a);

    const writeInId = store.addWriteIn({
      castVoteRecordId: cvrId1a,
      contestId: contest.id,
      electionId,
      isUndetected: false,
      optionId: writeInOptionId,
    });

    const { id: writeInCandidateId } = store.addWriteInCandidate({
      contestId: contest.id,
      electionId,
      name: writeInName,
    });
    store.setWriteInRecordUnofficialCandidate({
      candidateId: writeInCandidateId,
      type: 'write-in-candidate',
      writeInId,
    });

    expectWriteIns(store, { electionId, optionIds: [writeInOptionId] });
    expectWriteInCandidates(store, { electionId, names: [writeInName] });

    const cvrFile = assertDefined(store.getCvrFiles(electionId)[0]);
    const res = store.deleteCvrFile({ electionId, fileId: cvrFile.id });
    expect(res).toEqual({
      filename: expect.any(String),
      batchIds: [batch.batchId],
    });

    expectNoCvr(store, { electionId, cvrId: cvrId1a });
    expectNoBallotImages(store, { cvrId: cvrId1a });

    expectWriteIns(store, { electionId, optionIds: [] });
    expectWriteInCandidates(store, { electionId, names: [writeInName] });
  });

  async function newStore(
    settings: SystemSettings = systemSettings
  ): Promise<{ store: Store; electionId: Id }> {
    const store = Store.memoryStore(makeTemporaryDirectory());
    const importResult = await store.importElectionPackage({
      packagePath: await writeTempElectionZip({
        electionDefinition: electionDef,
        systemSettings: settings,
      }),
    });
    const { electionId } = importResult.unsafeUnwrap();
    return { store, electionId };
  }

  function addBallotImages(store: Store, cvrId: string) {
    for (const side of ['front', 'back'] as const) {
      store.addBallotImage({
        cvrId,
        electionDefinitionId: electionDefId,
        imageData: Buffer.from([]),
        side,
      });
    }
  }

  function expectBallotImages(store: Store, p: { cvrId: string }) {
    store.getBallotImagesAndLayouts(p);
  }

  function expectNoBallotImages(store: Store, p: { cvrId: string }) {
    expect(() => store.getBallotImagesAndLayouts(p)).toThrow();
  }

  function expectCvr(store: Store, p: { cvrId: string; electionId: string }) {
    store.getCastVoteRecordVoteInfo(p);
  }

  function expectNoCvr(store: Store, p: { cvrId: string; electionId: string }) {
    expect(() => store.getCastVoteRecordVoteInfo(p)).toThrow();
  }

  function expectWriteIns(
    store: Store,
    p: { electionId: Id; optionIds: Id[] }
  ) {
    const expected = [...p.optionIds]
      .sort()
      .map((id) => expect.objectContaining({ optionId: id }));

    const actual = store
      .getWriteInRecords({ electionId: p.electionId })
      .sort((a, b) => a.optionId.localeCompare(b.optionId));

    expect(actual).toEqual(expected);
  }

  function expectWriteInCandidates(
    store: Store,
    p: { electionId: Id; names: Id[] }
  ) {
    const expected = [...p.names]
      .sort()
      .map((name) => expect.objectContaining({ name }));

    const actual = store
      .getWriteInCandidates({ electionId: p.electionId })
      .sort((a, b) => a.name.localeCompare(b.name));

    expect(actual).toEqual(expected);
  }

  function mockCvr(p: {
    batchId: string;
    votes: Tabulation.Votes;
  }): MockCastVoteRecordFile[number] {
    return {
      batchId: p.batchId,
      // Using batch ID as a proxy for ballot ID for convenience:
      ballotId: p.batchId,
      ballotStyleGroupId: ballotStyle.groupId,
      scannerId,
      precinctId,
      votes: p.votes,
      votingMethod: 'precinct',
      card: { type: 'bmd' },
    };
  }

  function mockBatch(p: {
    batchId: string;
    label: string;
    electionId: string;
  }): ScannerBatch {
    return {
      ...p,
      scannerId,
      pollingPlaceId: 'polling-place-1',
      startedAt: expect.any(String),
    };
  }
});

describe('withholding unadjudicated central scan ballots from tallies', () => {
  let store: Store;
  let electionId: Id;
  let election: Election;

  async function setUpElection(settings: SystemSettings): Promise<void> {
    store = Store.memoryStore(makeTemporaryDirectory());
    const electionDefinition =
      electionTwoPartyPrimaryFixtures.readElectionDefinition();
    election = electionDefinition.election;
    electionId = (
      await store.importElectionPackage({
        packagePath: await writeTempElectionZip({
          electionDefinition,
          systemSettings: settings,
        }),
      })
    ).unsafeUnwrap().electionId;
    store.setCurrentElectionId(electionId);
  }

  function addCvrs(): { withheldCvrId: Id } {
    const cvrIds = addMockCvrFileToStore({
      electionId,
      store,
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
        },
        {
          ballotStyleGroupId: '2F',
          batchId: 'batch-central-undervote',
          scannerId: 'scanner-central',
          scannerMachineType: 'central',
          precinctId: 'precinct-1',
          votingMethod: 'precinct',
          votes: { 'aquarium-council-fish': ['manta-ray'] },
          card: { type: 'bmd' },
        },
        {
          ballotStyleGroupId: '2F',
          batchId: 'batch-precinct-write-in',
          scannerId: 'scanner-precinct',
          scannerMachineType: 'precinct',
          precinctId: 'precinct-1',
          votingMethod: 'precinct',
          votes: { 'aquarium-council-fish': ['manta-ray', 'write-in-0'] },
          card: { type: 'bmd' },
        },
        {
          ballotStyleGroupId: '2F',
          batchId: 'batch-legacy-write-in',
          scannerId: 'scanner-legacy',
          precinctId: 'precinct-1',
          votingMethod: 'precinct',
          votes: { 'aquarium-council-fish': ['manta-ray', 'write-in-0'] },
          card: { type: 'bmd' },
        },
      ],
      pollingPlaceId: 'polling-place-1',
    });
    return { withheldCvrId: assertDefined(cvrIds[0]) };
  }

  function getTallyBatchIds(excludeWithheldBallots: boolean): string[] {
    return [
      ...store.getCastVoteRecords({
        electionId,
        election,
        filter: {},
        excludeWithheldBallots,
      }),
    ]
      .map((cvr) => cvr.batchId)
      .sort();
  }

  test('setting enabled: tally queries exclude only unadjudicated central scan ballots needing adjudication', async () => {
    await setUpElection({
      ...DEFAULT_SYSTEM_SETTINGS,
      countCentralScanBallotsOnlyAfterAdjudication: true,
    });
    const { withheldCvrId } = addCvrs();

    // only the central write-in ballot is withheld; the undervoted central
    // ballot does not need adjudication under the default (empty) reasons,
    // and the legacy batch without a machine type is never withheld
    expect(getTallyBatchIds(true)).toEqual([
      'batch-central-clean',
      'batch-central-undervote',
      'batch-legacy-write-in',
      'batch-precinct-write-in',
    ]);
    // without the flag the query is unfiltered
    expect(getTallyBatchIds(false)).toHaveLength(5);
    // write-ins for tallies follow the same exclusion
    expect([
      ...store.getWriteInsForTallies({
        election,
        electionId,
        excludeWithheldBallots: true,
      }),
    ]).toHaveLength(2);
    expect([
      ...store.getWriteInsForTallies({
        election,
        electionId,
        excludeWithheldBallots: false,
      }),
    ]).toHaveLength(3);

    // resolving the ballot un-withholds it and bumps the tally data version
    // even though only is_adjudicated changes
    const dataVersionBefore = store.getCastVoteRecordsDataVersion(electionId);
    store.setCvrAdjudicated({ cvrId: withheldCvrId });
    expect(store.getCastVoteRecordsDataVersion(electionId)).toEqual(
      dataVersionBefore + 1
    );
    expect(getTallyBatchIds(true)).toHaveLength(5);
  });

  test('setting enabled: withholding follows the admin adjudication reasons', async () => {
    await setUpElection({
      ...DEFAULT_SYSTEM_SETTINGS,
      countCentralScanBallotsOnlyAfterAdjudication: true,
      adminAdjudicationReasons: [AdjudicationReason.Undervote],
    });
    addCvrs();

    // the undervoted central ballot is now withheld too
    expect(getTallyBatchIds(true)).toEqual([
      'batch-central-clean',
      'batch-legacy-write-in',
      'batch-precinct-write-in',
    ]);
  });

  test('setting disabled: no ballots are withheld', async () => {
    await setUpElection(DEFAULT_SYSTEM_SETTINGS);
    addCvrs();

    expect(getTallyBatchIds(true)).toHaveLength(5);
    expect([
      ...store.getWriteInsForTallies({
        election,
        electionId,
        excludeWithheldBallots: true,
      }),
    ]).toHaveLength(3);
  });
});

test('design election round trip', () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  expect(store.electionDefinition.getElectionInfo()).toEqual(undefined);

  const electionInfo = {
    electionId: 'design-election',
    type: 'primary',
    primaryType: 'combined',
    date: new DateWithoutTime('2026-11-03'),
    title: 'Primary Election',
    state: 'Demo State',
    jurisdictionName: 'Demo County',
    seal: '<svg>seal</svg>',
    signatureImage: '<svg>signature</svg>',
    signatureCaption: 'Clerk',
    languageCodes: [LanguageCode.ENGLISH],
  } as const;
  store.electionDefinition.createInProgressElection(
    {
      ...electionInfo,
      languageCodes: [...electionInfo.languageCodes],
    },
    DEFAULT_SYSTEM_SETTINGS,
    'MiBallot'
  );
  expect(store.electionDefinition.getElectionInfo()).toEqual(electionInfo);
  expect(
    store.electionDefinition.getBallotTemplateId('design-election')
  ).toEqual('MiBallot');

  const {
    signatureImage: _signatureImage,
    signatureCaption: _signatureCaption,
    ...withoutSignature
  } = electionInfo;
  store.electionDefinition.updateInProgressElectionInfo({
    ...withoutSignature,
    type: 'general',
    primaryType: null,
    title: 'General Election',
    languageCodes: [LanguageCode.ENGLISH, LanguageCode.SPANISH],
  });
  expect(store.electionDefinition.getElectionInfo()).toEqual({
    ...withoutSignature,
    type: 'general',
    primaryType: null,
    title: 'General Election',
    languageCodes: [LanguageCode.ENGLISH, LanguageCode.SPANISH],
  });

  store.electionDefinition.deleteInProgressElection();
  expect(store.electionDefinition.getElectionInfo()).toEqual(undefined);
});

test('getElectionDefinitionBallotFilePaths lists the built ballot files', () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  expect(store.getElectionDefinitionBallotFilePaths()).toEqual([]);

  store.electionDefinition.createInProgressElection(
    {
      electionId: 'design-election',
      type: 'general',
      primaryType: null,
      date: new DateWithoutTime('2026-11-03'),
      title: '',
      state: 'DEMO',
      jurisdictionName: '',
      seal: '',
      languageCodes: [LanguageCode.ENGLISH],
    },
    DEFAULT_SYSTEM_SETTINGS,
    'VxDefaultBallot'
  );
  store.electionDefinition.finalizeElection('design-election');
  expect(store.getElectionDefinitionBallotFilePaths()).toEqual([]);

  store.electionDefinition.completeElectionPackage('design-election', {
    ballotHash: 'ballot-hash',
    officialBallotsPath: 'design-election/official-ballots.zip',
    sampleBallotsPath: 'design-election/sample-ballots.zip',
    testBallotsPath: 'design-election/test-ballots.zip',
  });
  const filesPath = store.getElectionDefinitionFilesPath();
  expect(store.getElectionDefinitionBallotFilePaths()).toEqual([
    join(filesPath, 'design-election/official-ballots.zip'),
    join(filesPath, 'design-election/sample-ballots.zip'),
    join(filesPath, 'design-election/test-ballots.zip'),
  ]);
});

test('createInProgressElectionFromElection requires no election definition and no configured election', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const election: Election = {
    ...electionDefinition.election,
    contests: splitCandidateNames(electionDefinition.election.contests),
  };
  const electionInfo: ElectionInfoUpdate = {
    electionId: election.id,
    type: election.type,
    primaryType: getPrimaryElectionType(election),
    date: election.date,
    title: election.title,
    state: election.state,
    jurisdictionName: election.jurisdiction.name,
    seal: election.seal,
    languageCodes: [LanguageCode.ENGLISH],
  };
  function createFromElection(loadedFromConfiguredElection = false) {
    return store.electionDefinition.createInProgressElectionFromElection({
      electionInfo,
      election,
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
      ballotTemplateId: 'VxDefaultBallot',
      loadedFromConfiguredElection,
    });
  }

  expect(() => createFromElection(true)).toThrow(
    'A loaded election definition needs a configured election.'
  );

  const { electionId } = (
    await store.importElectionPackage({
      packagePath: await writeTempElectionZip({ electionDefinition }),
    })
  ).unsafeUnwrap();
  store.setCurrentElectionId(electionId);
  expect(createFromElection).toThrow(
    'Cannot create an election definition while an election is configured.'
  );
  expect(store.electionDefinition.getElectionInfo()).toEqual(undefined);

  store.setCurrentElectionId(undefined);
  expect(createFromElection()).toEqual(ok());
  expect(createFromElection).toThrow('An election definition already exists.');
});

test('only one design election can exist', () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionInfo = {
    electionId: 'design-election',
    type: 'general',
    primaryType: null,
    date: new DateWithoutTime('2026-11-03'),
    title: '',
    state: 'DEMO',
    jurisdictionName: '',
    seal: '',
    languageCodes: [LanguageCode.ENGLISH],
  } as const;
  store.electionDefinition.createInProgressElection(
    {
      ...electionInfo,
      languageCodes: [...electionInfo.languageCodes],
    },
    DEFAULT_SYSTEM_SETTINGS,
    'VxDefaultBallot'
  );
  expect(() =>
    store.electionDefinition.createInProgressElection(
      {
        ...electionInfo,
        electionId: 'another-design-election',
        languageCodes: [...electionInfo.languageCodes],
      },
      DEFAULT_SYSTEM_SETTINGS,
      'VxDefaultBallot'
    )
  ).toThrow();

  store.electionDefinition.deleteInProgressElection();
  store.electionDefinition.createInProgressElection(
    {
      ...electionInfo,
      electionId: 'another-design-election',
      languageCodes: [...electionInfo.languageCodes],
    },
    DEFAULT_SYSTEM_SETTINGS,
    'VxDefaultBallot'
  );
  expect(store.electionDefinition.getElectionInfo()?.electionId).toEqual(
    'another-design-election'
  );
});

test('getElection assembles the in-progress election', () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const electionInfo = {
    electionId: 'design-election',
    type: 'general',
    primaryType: null,
    date: new DateWithoutTime('2026-11-03'),
    title: 'General Election',
    state: 'Demo State',
    jurisdictionName: 'Demo County',
    seal: '<svg>seal</svg>',
    signatureImage: '<svg>signature</svg>',
    signatureCaption: 'Clerk',
    languageCodes: [LanguageCode.ENGLISH],
  } as const;
  store.electionDefinition.createInProgressElection(
    {
      ...electionInfo,
      languageCodes: [...electionInfo.languageCodes],
    },
    DEFAULT_SYSTEM_SETTINGS,
    'VxDefaultBallot'
  );
  store.electionDefinition
    .updateDistricts({
      electionId: 'design-election',
      newDistricts: [{ id: 'district-1', name: 'District 1' }],
    })
    .unsafeUnwrap();
  const precinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    districtIds: ['district-1'],
  };
  store.electionDefinition
    .createPrecinct({ electionId: 'design-election', newPrecinct: precinct })
    .unsafeUnwrap();
  const pollingPlace: PollingPlace = {
    id: 'polling-place-1',
    name: 'Town Hall',
    type: 'election_day',
    precincts: { [precinct.id]: { type: 'whole' } },
  };
  store.electionDefinition
    .setPollingPlace({ electionId: 'design-election', place: pollingPlace })
    .unsafeUnwrap();
  const party: Party = {
    id: 'party-1',
    name: 'Democrat',
    fullName: 'Democratic Party',
    abbrev: 'D',
  };
  store.electionDefinition
    .updateParties({ electionId: 'design-election', newParties: [party] })
    .unsafeUnwrap();
  const contest: CandidateContest = {
    id: 'contest-1',
    type: 'candidate',
    title: 'Mayor',
    districtId: 'district-1',
    seats: 1,
    allowWriteIns: true,
    candidates: [
      {
        id: 'candidate-1',
        firstName: 'Ada',
        lastName: 'Lovelace',
        name: 'Ada Lovelace',
        partyIds: [party.id],
      },
    ],
  };
  store.electionDefinition
    .createContest({ electionId: 'design-election', newContest: contest })
    .unsafeUnwrap();

  expect(
    store.electionDefinition.getElection('design-election')?.election
  ).toEqual({
    id: 'design-election',
    type: 'general',
    title: 'General Election',
    date: new DateWithoutTime('2026-11-03'),
    state: 'Demo State',
    jurisdiction: { id: 'jurisdiction', name: 'Demo County' },
    seal: '<svg>seal</svg>',
    signature: { image: '<svg>signature</svg>', caption: 'Clerk' },
    districts: [{ id: 'district-1', name: 'District 1' }],
    precincts: [precinct],
    pollingPlaces: [pollingPlace],
    parties: [party],
    contests: [contest],
    ballotStyles: [
      {
        id: '1_en',
        groupId: '1',
        precincts: [precinct.id],
        districts: ['district-1'],
        languages: [LanguageCode.ENGLISH],
      },
    ],
    ballotLayout: { paperSize: 'letter', metadataEncoding: 'qr-code' },
    ballotStrings: {},
  });
  expect(store.electionDefinition.getElection('other-election')).toEqual(
    undefined
  );

  store.electionDefinition.updateInProgressElectionInfo({
    ...electionInfo,
    signatureCaption: undefined,
    languageCodes: [...electionInfo.languageCodes],
  });
  expect(
    store.electionDefinition.getElection('design-election')?.election.signature
  ).toEqual(undefined);
});

describe('design finalization and election package', () => {
  const electionId = 'design-election';
  const designSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    enableEarlyVoting: true,
  };

  function setUpStore(): Store {
    const store = Store.memoryStore(makeTemporaryDirectory());
    store.electionDefinition.createInProgressElection(
      {
        electionId,
        type: 'general',
        primaryType: null,
        date: new DateWithoutTime('2026-11-03'),
        title: '',
        state: 'DEMO',
        jurisdictionName: '',
        seal: '',
        languageCodes: [LanguageCode.ENGLISH],
      },
      designSystemSettings,
      'VxDefaultBallot'
    );
    return store;
  }

  test('system settings are kept from creation', () => {
    const store = setUpStore();
    expect(store.electionDefinition.getSystemSettings(electionId)).toEqual(
      designSystemSettings
    );
    expect(() =>
      store.electionDefinition.getSystemSettings('other-election')
    ).toThrow('Election not found');
  });

  test('finalize and build', () => {
    const store = setUpStore();
    expect(store.electionDefinition.isElectionEditable(electionId)).toEqual(
      true
    );
    expect(store.electionDefinition.getElectionPackage(electionId)).toEqual(
      undefined
    );

    store.electionDefinition.finalizeElection(electionId);
    expect(store.electionDefinition.isElectionEditable(electionId)).toEqual(
      false
    );
    expect(store.electionDefinition.getElectionPackage(electionId)).toEqual({
      status: 'building',
    });
    expect(() => store.electionDefinition.finalizeElection(electionId)).toThrow(
      'Election is not in progress'
    );

    store.electionDefinition.updateElectionPackageProgress(electionId, {
      label: 'Rendering ballots',
      progress: 1,
      total: 4,
    });
    expect(store.electionDefinition.getElectionPackage(electionId)).toEqual({
      status: 'building',
      progress: { label: 'Rendering ballots', progress: 1, total: 4 },
    });

    store.electionDefinition.completeElectionPackage(electionId, {
      ballotHash: 'ballot-hash',
      officialBallotsPath: 'official-ballots.zip',
      testBallotsPath: 'test-ballots.zip',
    });
    expect(store.electionDefinition.getElectionPackage(electionId)).toEqual({
      status: 'succeeded',
      ballotHash: 'ballot-hash',
      officialBallotsPath: 'official-ballots.zip',
      sampleBallotsPath: undefined,
      testBallotsPath: 'test-ballots.zip',
    });

    store.electionDefinition.updateElectionPackageProgress(electionId, {
      label: 'Rendering ballots',
      progress: 2,
      total: 4,
    });
    store.electionDefinition.failElectionPackage(electionId, 'too late');
    expect(store.electionDefinition.getElectionPackage(electionId)).toEqual(
      expect.objectContaining({ status: 'succeeded' })
    );

    expect(store.electionDefinition.isElectionEditable(electionId)).toEqual(
      false
    );
  });

  test('an election package can have sample ballots and no test ballots', () => {
    const store = setUpStore();
    store.electionDefinition.finalizeElection(electionId);
    store.electionDefinition.completeElectionPackage(electionId, {
      ballotHash: 'ballot-hash',
      officialBallotsPath: 'official-ballots.zip',
      sampleBallotsPath: 'sample-ballots.zip',
    });
    expect(store.electionDefinition.getElectionPackage(electionId)).toEqual({
      status: 'succeeded',
      ballotHash: 'ballot-hash',
      officialBallotsPath: 'official-ballots.zip',
      sampleBallotsPath: 'sample-ballots.zip',
      testBallotsPath: undefined,
    });
  });

  test('a failed election package keeps its error and returns the election to editing, and it can be finalized again', () => {
    const store = setUpStore();
    store.electionDefinition.finalizeElection(electionId);
    store.electionDefinition.failElectionPackage(electionId, 'layout error');
    expect(store.electionDefinition.getElectionPackage(electionId)).toEqual({
      status: 'failed',
      error: 'layout error',
    });
    expect(store.electionDefinition.isElectionEditable(electionId)).toEqual(
      true
    );

    store.electionDefinition.finalizeElection(electionId);
    expect(store.electionDefinition.getElectionPackage(electionId)).toEqual({
      status: 'building',
    });
  });

  test('fails interrupted election packages', () => {
    const store = setUpStore();
    expect(
      store.electionDefinition.failInterruptedElectionPackages('restarted')
    ).toEqual([]);

    store.electionDefinition.finalizeElection(electionId);
    expect(
      store.electionDefinition.failInterruptedElectionPackages('restarted')
    ).toEqual([electionId]);
    expect(store.electionDefinition.getElectionPackage(electionId)).toEqual({
      status: 'failed',
      error: 'restarted',
    });
    expect(store.electionDefinition.isElectionEditable(electionId)).toEqual(
      true
    );
  });

  test('editability rejects an unknown election', () => {
    const store = setUpStore();
    expect(() =>
      store.electionDefinition.isElectionEditable('other-election')
    ).toThrow('Election not found');
  });

  test('deleting the election deletes its election package', () => {
    const store = setUpStore();
    store.electionDefinition.finalizeElection(electionId);
    store.electionDefinition.deleteInProgressElection();
    expect(store.electionDefinition.getElectionPackage(electionId)).toEqual(
      undefined
    );
  });
});

describe('design ballot layout and ballot styles', () => {
  const electionId = 'design-election';

  function setUpStore(): Store {
    const store = Store.memoryStore(makeTemporaryDirectory());
    store.electionDefinition.createInProgressElection(
      {
        electionId,
        type: 'general',
        primaryType: null,
        date: new DateWithoutTime('2026-11-03'),
        title: '',
        state: 'DEMO',
        jurisdictionName: '',
        seal: '',
        languageCodes: [LanguageCode.ENGLISH, LanguageCode.SPANISH],
      },
      DEFAULT_SYSTEM_SETTINGS,
      'VxDefaultBallot'
    );
    return store;
  }

  test('ballot layout settings default to letter and not compact', () => {
    const store = setUpStore();
    expect(
      store.electionDefinition.getBallotLayoutSettings(electionId)
    ).toEqual({ paperSize: HmpbBallotPaperSize.Letter, compact: false });
  });

  test('update ballot layout settings', () => {
    const store = setUpStore();
    store.electionDefinition.updateBallotLayoutSettings({
      electionId,
      paperSize: HmpbBallotPaperSize.Legal,
      compact: true,
    });
    expect(
      store.electionDefinition.getBallotLayoutSettings(electionId)
    ).toEqual({ paperSize: HmpbBallotPaperSize.Legal, compact: true });
    expect(
      store.electionDefinition.getElection(electionId)?.election.ballotLayout
    ).toEqual({
      paperSize: HmpbBallotPaperSize.Legal,
      metadataEncoding: 'qr-code',
    });

    store.electionDefinition.updateBallotLayoutSettings({
      electionId,
      paperSize: HmpbBallotPaperSize.Letter,
      compact: false,
    });
    expect(
      store.electionDefinition.getBallotLayoutSettings(electionId)
    ).toEqual({ paperSize: HmpbBallotPaperSize.Letter, compact: false });
  });

  test('ballot layout settings reject an unknown election', () => {
    const store = setUpStore();
    expect(() =>
      store.electionDefinition.getBallotLayoutSettings('other-election')
    ).toThrow('Election not found');
    expect(() =>
      store.electionDefinition.updateBallotLayoutSettings({
        electionId: 'other-election',
        paperSize: HmpbBallotPaperSize.Legal,
        compact: true,
      })
    ).toThrow('Election not found');
  });

  test('ballot styles group precincts by district and language', () => {
    const store = setUpStore();
    expect(store.electionDefinition.listBallotStyles(electionId)).toEqual([]);

    store.electionDefinition
      .updateDistricts({
        electionId,
        newDistricts: [
          { id: 'district-1', name: 'District 1' },
          { id: 'district-2', name: 'District 2' },
        ],
      })
      .unsafeUnwrap();
    for (const [id, districtIds] of [
      ['precinct-1', ['district-1']],
      ['precinct-2', ['district-1']],
      ['precinct-3', ['district-1', 'district-2']],
    ] as const) {
      store.electionDefinition
        .createPrecinct({
          electionId,
          newPrecinct: { id, name: id, districtIds: [...districtIds] },
        })
        .unsafeUnwrap();
    }
    for (const districtId of ['district-1', 'district-2']) {
      store.electionDefinition
        .createContest({
          electionId,
          newContest: {
            id: `contest-${districtId}`,
            type: 'yesno',
            title: `Measure ${districtId}`,
            districtId,
            description: 'Description',
            options: [
              { id: `yes-${districtId}`, label: 'Yes' },
              { id: `no-${districtId}`, label: 'No' },
            ],
          },
        })
        .unsafeUnwrap();
    }

    expect(store.electionDefinition.listBallotStyles(electionId)).toEqual([
      {
        id: '1_en',
        groupId: '1',
        precincts: ['precinct-1', 'precinct-2'],
        districts: ['district-1'],
        languages: [LanguageCode.ENGLISH],
      },
      {
        id: '1_es-US',
        groupId: '1',
        precincts: ['precinct-1', 'precinct-2'],
        districts: ['district-1'],
        languages: [LanguageCode.SPANISH],
      },
      {
        id: '2_en',
        groupId: '2',
        precincts: ['precinct-3'],
        districts: ['district-1', 'district-2'],
        languages: [LanguageCode.ENGLISH],
      },
      {
        id: '2_es-US',
        groupId: '2',
        precincts: ['precinct-3'],
        districts: ['district-1', 'district-2'],
        languages: [LanguageCode.SPANISH],
      },
    ]);
  });

  test('candidate orderings for each ballot style group', () => {
    const store = setUpStore();
    expect(
      store.electionDefinition.getElection(electionId)?.candidateOrderings
    ).toEqual(new Map());

    store.electionDefinition
      .updateDistricts({
        electionId,
        newDistricts: [{ id: 'district-1', name: 'District 1' }],
      })
      .unsafeUnwrap();
    store.electionDefinition
      .createPrecinct({
        electionId,
        newPrecinct: {
          id: 'precinct-1',
          name: 'precinct-1',
          districtIds: ['district-1'],
        },
      })
      .unsafeUnwrap();
    store.electionDefinition
      .createContest({
        electionId,
        newContest: {
          id: 'contest-1',
          type: 'candidate',
          title: 'Mayor',
          districtId: 'district-1',
          seats: 1,
          allowWriteIns: false,
          candidates: [
            {
              id: 'candidate-1',
              firstName: 'Ada',
              lastName: 'Lovelace',
              name: 'Ada Lovelace',
            },
            {
              id: 'candidate-2',
              firstName: 'Alan',
              lastName: 'Turing',
              name: 'Alan Turing',
            },
          ],
        },
      })
      .unsafeUnwrap();

    const { election, candidateOrderings } = assertDefined(
      store.electionDefinition.getElection(electionId)
    );
    expect(election.ballotStyles.map(({ groupId }) => groupId)).toEqual([
      '1',
      '1',
    ]);
    expect([...candidateOrderings.keys()]).toEqual(['1']);
    expect(
      candidateOrderings.get('1')?.['contest-1']?.map(({ id }) => id)
    ).toEqual(['candidate-1', 'candidate-2']);
    expect(
      store.electionDefinition.getElection('other-election')
    ).toBeUndefined();
  });

  test('ballot styles reject an unknown election', () => {
    const store = Store.memoryStore(makeTemporaryDirectory());
    expect(() =>
      store.electionDefinition.listBallotStyles(electionId)
    ).toThrow();
    const storeWithElection = setUpStore();
    expect(() =>
      storeWithElection.electionDefinition.listBallotStyles('other-election')
    ).toThrow('Election not found');
  });
});

describe('design districts', () => {
  const electionId = 'design-election';

  function setUpStore(): Store {
    const store = Store.memoryStore(makeTemporaryDirectory());
    store.electionDefinition.createInProgressElection(
      {
        electionId,
        type: 'general',
        primaryType: null,
        date: new DateWithoutTime('2026-11-03'),
        title: '',
        state: 'DEMO',
        jurisdictionName: '',
        seal: '',
        languageCodes: [LanguageCode.ENGLISH],
      },
      DEFAULT_SYSTEM_SETTINGS,
      'VxDefaultBallot'
    );
    return store;
  }

  test('add, rename and delete districts', () => {
    const store = setUpStore();
    expect(store.electionDefinition.listDistricts(electionId)).toEqual([]);

    expect(
      store.electionDefinition.updateDistricts({
        electionId,
        newDistricts: [
          { id: 'd10', name: 'District 10' },
          { id: 'd2', name: 'District 2' },
          { id: 'd1', name: 'District 1' },
        ],
      })
    ).toEqual(ok());
    expect(store.electionDefinition.listDistricts(electionId)).toEqual([
      { id: 'd1', name: 'District 1' },
      { id: 'd2', name: 'District 2' },
      { id: 'd10', name: 'District 10' },
    ]);

    expect(
      store.electionDefinition.updateDistricts({
        electionId,
        deletedDistrictIds: ['d1'],
        updatedDistricts: [{ id: 'd2', name: 'District 1' }],
        newDistricts: [{ id: 'd3', name: 'District 3' }],
      })
    ).toEqual(ok());
    expect(store.electionDefinition.listDistricts(electionId)).toEqual([
      { id: 'd2', name: 'District 1' },
      { id: 'd3', name: 'District 3' },
      { id: 'd10', name: 'District 10' },
    ]);
  });

  test('duplicate names roll back the whole update', () => {
    const store = setUpStore();
    const districts = [
      { id: 'd1', name: 'District 1' },
      { id: 'd2', name: 'District 2' },
    ];
    store.electionDefinition
      .updateDistricts({
        electionId,
        newDistricts: districts,
      })
      .unsafeUnwrap();

    expect(
      store.electionDefinition.updateDistricts({
        electionId,
        deletedDistrictIds: ['d2'],
        newDistricts: [{ id: 'd3', name: 'District 1' }],
      })
    ).toEqual(err({ code: 'duplicate-name', districtId: 'd3' }));
    expect(
      store.electionDefinition.updateDistricts({
        electionId,
        updatedDistricts: [{ id: 'd2', name: 'District 1' }],
      })
    ).toEqual(err({ code: 'duplicate-name', districtId: 'd2' }));
    expect(store.electionDefinition.listDistricts(electionId)).toEqual(
      districts
    );
  });

  test('rejects unknown and conflicting district ids', () => {
    const store = setUpStore();
    store.electionDefinition
      .updateDistricts({
        electionId,
        newDistricts: [{ id: 'd1', name: 'District 1' }],
      })
      .unsafeUnwrap();

    expect(() =>
      store.electionDefinition.updateDistricts({
        electionId,
        updatedDistricts: [{ id: 'missing', name: 'District 2' }],
      })
    ).toThrow('District not found');
    expect(() =>
      store.electionDefinition.updateDistricts({
        electionId,
        newDistricts: [{ id: 'd1', name: 'District 2' }],
      })
    ).toThrow();
    expect(store.electionDefinition.listDistricts(electionId)).toEqual([
      { id: 'd1', name: 'District 1' },
    ]);
  });

  test('rejects blank district names without saving', () => {
    const store = setUpStore();
    store.electionDefinition
      .updateDistricts({
        electionId,
        newDistricts: [{ id: 'd1', name: 'District 1' }],
      })
      .unsafeUnwrap();

    expect(() =>
      store.electionDefinition.updateDistricts({
        electionId,
        deletedDistrictIds: ['d1'],
        newDistricts: [{ id: 'd2', name: '' }],
      })
    ).toThrow();
    expect(() =>
      store.electionDefinition.updateDistricts({
        electionId,
        updatedDistricts: [{ id: 'd1', name: '' }],
      })
    ).toThrow();
    expect(store.electionDefinition.listDistricts(electionId)).toEqual([
      { id: 'd1', name: 'District 1' },
    ]);
  });

  test('deleting the election deletes its districts', () => {
    const store = setUpStore();
    store.electionDefinition
      .updateDistricts({
        electionId,
        newDistricts: [{ id: 'd1', name: 'District 1' }],
      })
      .unsafeUnwrap();

    store.electionDefinition.deleteInProgressElection();
    expect(store.electionDefinition.listDistricts(electionId)).toEqual([]);
  });
});

describe('design parties', () => {
  const electionId = 'design-election';
  const democrats: Party = {
    id: 'p1',
    name: 'Democrat',
    fullName: 'Democratic Party',
    abbrev: 'D',
  };
  const republicans: Party = {
    id: 'p2',
    name: 'Republican',
    fullName: 'Republican Party',
    abbrev: 'R',
  };

  function setUpStore(): Store {
    const store = Store.memoryStore(makeTemporaryDirectory());
    store.electionDefinition.createInProgressElection(
      {
        electionId,
        type: 'general',
        primaryType: null,
        date: new DateWithoutTime('2026-11-03'),
        title: '',
        state: 'DEMO',
        jurisdictionName: '',
        seal: '',
        languageCodes: [LanguageCode.ENGLISH],
      },
      DEFAULT_SYSTEM_SETTINGS,
      'VxDefaultBallot'
    );
    return store;
  }

  test('add, edit and delete parties', () => {
    const store = setUpStore();
    expect(store.electionDefinition.listParties(electionId)).toEqual([]);

    const party10: Party = {
      id: 'p10',
      name: 'Party 10',
      fullName: 'Party 10 Full',
      abbrev: 'P10',
    };
    const party2: Party = {
      id: 'p3',
      name: 'Party 2',
      fullName: 'Party 2 Full',
      abbrev: 'P2',
    };
    const greens: Party = {
      id: 'p5',
      name: 'green',
      fullName: 'Green Party',
      abbrev: 'G',
    };
    expect(
      store.electionDefinition.updateParties({
        electionId,
        newParties: [party10, republicans, greens, party2, democrats],
      })
    ).toEqual(ok());
    expect(store.electionDefinition.listParties(electionId)).toEqual([
      democrats,
      greens,
      party10,
      party2,
      republicans,
    ]);

    const editedRepublicans: Party = {
      id: 'p2',
      name: 'Democrat',
      fullName: 'Grand Old Party',
      abbrev: 'GOP',
    };
    const libertarians: Party = {
      id: 'p4',
      name: 'Libertarian',
      fullName: 'Libertarian Party',
      abbrev: 'L',
    };
    expect(
      store.electionDefinition.updateParties({
        electionId,
        deletedPartyIds: ['p1', 'p10'],
        updatedParties: [editedRepublicans],
        newParties: [libertarians],
      })
    ).toEqual(ok());
    expect(store.electionDefinition.listParties(electionId)).toEqual([
      editedRepublicans,
      greens,
      libertarians,
      party2,
    ]);
  });

  test.each([
    {
      description: 'name, full name and abbreviation',
      conflict: { name: 'Democrat', fullName: 'Democratic Party', abbrev: 'D' },
      code: 'duplicate-name',
    },
    {
      description: 'full name and abbreviation',
      conflict: { name: 'Other', fullName: 'Democratic Party', abbrev: 'D' },
      code: 'duplicate-full-name',
    },
    {
      description: 'abbreviation',
      conflict: { name: 'Other', fullName: 'Other Party', abbrev: 'D' },
      code: 'duplicate-abbrev',
    },
  ] as const)(
    'a party with the same $description is rejected as $code without saving',
    ({ conflict, code }) => {
      const store = setUpStore();
      store.electionDefinition
        .updateParties({ electionId, newParties: [democrats, republicans] })
        .unsafeUnwrap();

      expect(
        store.electionDefinition.updateParties({
          electionId,
          deletedPartyIds: ['p2'],
          newParties: [{ id: 'p3', ...conflict }],
        })
      ).toEqual(err({ code, partyId: 'p3' }));
      expect(
        store.electionDefinition.updateParties({
          electionId,
          updatedParties: [{ id: 'p2', ...conflict }],
        })
      ).toEqual(err({ code, partyId: 'p2' }));
      expect(store.electionDefinition.listParties(electionId)).toEqual([
        democrats,
        republicans,
      ]);
    }
  );

  test('rejects unknown and conflicting party ids', () => {
    const store = setUpStore();
    store.electionDefinition
      .updateParties({ electionId, newParties: [democrats] })
      .unsafeUnwrap();

    expect(() =>
      store.electionDefinition.updateParties({
        electionId,
        updatedParties: [{ ...republicans, id: 'missing' }],
      })
    ).toThrow('Party not found');
    expect(() =>
      store.electionDefinition.updateParties({
        electionId,
        newParties: [{ ...republicans, id: 'p1' }],
      })
    ).toThrow();
    expect(store.electionDefinition.listParties(electionId)).toEqual([
      democrats,
    ]);
  });

  test.each(['name', 'fullName', 'abbrev'] as const)(
    'rejects a blank %s without saving',
    (field) => {
      const store = setUpStore();
      store.electionDefinition
        .updateParties({ electionId, newParties: [democrats] })
        .unsafeUnwrap();

      expect(() =>
        store.electionDefinition.updateParties({
          electionId,
          deletedPartyIds: ['p1'],
          newParties: [{ ...republicans, [field]: '' }],
        })
      ).toThrow();
      expect(() =>
        store.electionDefinition.updateParties({
          electionId,
          updatedParties: [{ ...democrats, [field]: '' }],
        })
      ).toThrow();
      expect(store.electionDefinition.listParties(electionId)).toEqual([
        democrats,
      ]);
    }
  );

  test('parties for an unknown election are not saved', () => {
    const store = setUpStore();
    expect(() =>
      store.electionDefinition.updateParties({
        electionId: 'missing',
        newParties: [democrats],
      })
    ).toThrow();
    expect(store.electionDefinition.listParties('missing')).toEqual([]);
  });

  test('deleting parties for another election has no effect', () => {
    const store = setUpStore();
    store.electionDefinition
      .updateParties({ electionId, newParties: [democrats] })
      .unsafeUnwrap();

    expect(
      store.electionDefinition.updateParties({
        electionId: 'other',
        deletedPartyIds: [democrats.id],
      })
    ).toEqual(ok());
    expect(store.electionDefinition.listParties(electionId)).toEqual([
      democrats,
    ]);
  });

  test('deleting the election deletes its parties', () => {
    const store = setUpStore();
    store.electionDefinition
      .updateParties({ electionId, newParties: [democrats] })
      .unsafeUnwrap();

    store.electionDefinition.deleteInProgressElection();
    expect(store.electionDefinition.listParties(electionId)).toEqual([]);
  });
});

describe('design contests', () => {
  const electionId = 'design-election';
  const democrats: Party = {
    id: 'party-d',
    name: 'Democrat',
    fullName: 'Democratic Party',
    abbrev: 'D',
  };
  const republicans: Party = {
    id: 'party-r',
    name: 'Republican',
    fullName: 'Republican Party',
    abbrev: 'R',
  };
  const mayor: CandidateContest = {
    id: 'mayor',
    type: 'candidate',
    title: 'Mayor',
    districtId: 'district-1',
    seats: 1,
    allowWriteIns: true,
    termDescription: '4 years',
    candidates: [
      {
        id: 'candidate-1',
        firstName: 'Ada',
        middleName: 'B.',
        lastName: 'Lovelace',
        name: 'Ada B. Lovelace',
        designation: 'Incumbent',
        partyIds: [republicans.id, democrats.id],
      },
      {
        id: 'candidate-2',
        firstName: 'Grace',
        lastName: 'Hopper',
        name: 'Grace Hopper',
      },
    ],
  };
  const council: CandidateContest = {
    id: 'council',
    type: 'candidate',
    title: 'City Council',
    districtId: 'district-2',
    seats: 2,
    allowWriteIns: false,
    partyId: democrats.id,
    candidates: [
      {
        id: 'candidate-3',
        firstName: 'Alan',
        lastName: 'Turing',
        name: 'Alan Turing',
        partyIds: [democrats.id],
      },
    ],
  };
  const measure: YesNoContest = {
    id: 'measure',
    type: 'yesno',
    title: 'Measure 1',
    districtId: 'district-1',
    description: '<p>Should we?</p>',
    options: [
      { id: 'measure-yes', label: 'Yes' },
      { id: 'measure-no', label: 'No' },
    ],
  };

  const listedMayor: CandidateContest = {
    ...mayor,
    candidates: [
      { ...mayor.candidates[0]!, partyIds: [democrats.id, republicans.id] },
      mayor.candidates[1]!,
    ],
  };
  const otherMeasure: YesNoContest = {
    ...measure,
    id: 'other-measure',
    title: 'Other Measure',
    options: [
      { id: 'other-measure-yes', label: 'Yes' },
      { id: 'other-measure-no', label: 'No' },
    ],
  };

  function setUpStore(): Store {
    const store = Store.memoryStore(makeTemporaryDirectory());
    store.electionDefinition.createInProgressElection(
      {
        electionId,
        type: 'primary',
        primaryType: 'closed',
        date: new DateWithoutTime('2026-11-03'),
        title: '',
        state: 'DEMO',
        jurisdictionName: '',
        seal: '',
        languageCodes: [LanguageCode.ENGLISH],
      },
      DEFAULT_SYSTEM_SETTINGS,
      'VxDefaultBallot'
    );
    store.electionDefinition
      .updateDistricts({
        electionId,
        newDistricts: [
          { id: 'district-1', name: 'District 1' },
          { id: 'district-2', name: 'District 2' },
        ],
      })
      .unsafeUnwrap();
    store.electionDefinition
      .updateParties({ electionId, newParties: [democrats, republicans] })
      .unsafeUnwrap();
    return store;
  }

  test('add, edit and delete contests', () => {
    const store = setUpStore();
    expect(store.electionDefinition.listContests(electionId)).toEqual([]);

    expect(
      store.electionDefinition.createContest({ electionId, newContest: mayor })
    ).toEqual(ok());
    expect(
      store.electionDefinition.createContest({
        electionId,
        newContest: measure,
      })
    ).toEqual(ok());
    expect(store.electionDefinition.listContests(electionId)).toEqual([
      listedMayor,
      measure,
    ]);

    const editedMayor: CandidateContest = {
      ...mayor,
      title: 'Mayor of the City',
      seats: 2,
      allowWriteIns: false,
      partyId: republicans.id,
      termDescription: undefined,
      candidates: [
        {
          id: 'candidate-2',
          firstName: 'Grace',
          middleName: 'M.',
          lastName: 'Hopper',
          name: 'Grace M. Hopper',
          partyIds: [republicans.id],
        },
        {
          id: 'candidate-4',
          firstName: 'Katherine',
          lastName: 'Johnson',
          name: 'Katherine Johnson',
        },
      ],
    };
    const editedMeasure: YesNoContest = {
      ...measure,
      title: 'Measure 2',
      description: '<p>Should we not?</p>',
      options: [
        { id: 'measure-yes', label: 'For' },
        { id: 'measure-no', label: 'Against' },
        { id: 'measure-abstain', label: 'Abstain' },
      ],
    };
    expect(
      store.electionDefinition.updateContest({
        electionId,
        updatedContest: editedMayor,
      })
    ).toEqual(ok());
    expect(
      store.electionDefinition.updateContest({
        electionId,
        updatedContest: editedMeasure,
      })
    ).toEqual(ok());
    expect(store.electionDefinition.listContests(electionId)).toEqual([
      editedMayor,
      editedMeasure,
    ]);

    store.electionDefinition.deleteContest({ electionId, contestId: mayor.id });
    expect(store.electionDefinition.listContests(electionId)).toEqual([
      editedMeasure,
    ]);
  });

  test('candidate names are joined from the name parts given', () => {
    const store = setUpStore();
    const contest: CandidateContest = {
      ...council,
      candidates: [{ id: 'candidate-5', middleName: 'Cher', name: 'Cher' }],
    };
    store.electionDefinition
      .createContest({ electionId, newContest: contest })
      .unsafeUnwrap();

    expect(store.electionDefinition.listContests(electionId)).toEqual([
      contest,
    ]);
  });

  test('changing a contest type replaces its fields', () => {
    const store = setUpStore();
    store.electionDefinition
      .createContest({ electionId, newContest: mayor })
      .unsafeUnwrap();

    const mayorMeasure: YesNoContest = { ...measure, id: mayor.id };
    store.electionDefinition
      .updateContest({ electionId, updatedContest: mayorMeasure })
      .unsafeUnwrap();
    expect(store.electionDefinition.listContests(electionId)).toEqual([
      mayorMeasure,
    ]);

    store.electionDefinition
      .updateContest({ electionId, updatedContest: mayor })
      .unsafeUnwrap();
    expect(store.electionDefinition.listContests(electionId)).toEqual([
      listedMayor,
    ]);
  });

  test('candidate contests go before ballot measures and edits keep their position', () => {
    const store = setUpStore();
    const measure2: YesNoContest = {
      ...measure,
      id: 'measure-2',
      title: 'Measure 2',
      options: [
        { id: 'measure-2-yes', label: 'Yes' },
        { id: 'measure-2-no', label: 'No' },
      ],
    };
    for (const contest of [measure, mayor, measure2, council]) {
      store.electionDefinition
        .createContest({ electionId, newContest: contest })
        .unsafeUnwrap();
    }
    expect(
      store.electionDefinition.listContests(electionId).map((c) => c.id)
    ).toEqual([mayor.id, council.id, measure.id, measure2.id]);

    store.electionDefinition
      .updateContest({
        electionId,
        updatedContest: { ...mayor, title: 'Mayor of the City' },
      })
      .unsafeUnwrap();
    expect(
      store.electionDefinition.listContests(electionId).map((c) => c.id)
    ).toEqual([mayor.id, council.id, measure.id, measure2.id]);
  });

  test('reorder contests', () => {
    const store = setUpStore();
    for (const contest of [mayor, council, measure]) {
      store.electionDefinition
        .createContest({ electionId, newContest: contest })
        .unsafeUnwrap();
    }

    store.electionDefinition.reorderContests({
      electionId,
      contestIds: [measure.id, mayor.id, council.id],
    });
    expect(
      store.electionDefinition.listContests(electionId).map((c) => c.id)
    ).toEqual([measure.id, mayor.id, council.id]);

    expect(() =>
      store.electionDefinition.reorderContests({
        electionId,
        contestIds: [mayor.id, council.id],
      })
    ).toThrow('Contest list is out of date');
    expect(() =>
      store.electionDefinition.reorderContests({
        electionId,
        contestIds: [mayor.id, mayor.id, council.id],
      })
    ).toThrow('Contest list is out of date');
    expect(() =>
      store.electionDefinition.reorderContests({
        electionId,
        contestIds: [council.id, mayor.id, 'missing'],
      })
    ).toThrow('Contest list is out of date');
    expect(
      store.electionDefinition.listContests(electionId).map((c) => c.id)
    ).toEqual([measure.id, mayor.id, council.id]);
  });

  test.each([
    {
      description:
        'a candidate contest with the same district, title, seats, term and party',
      existing: mayor,
      conflict: { ...mayor, id: 'mayor-2', candidates: [] },
      error: 'duplicate-contest',
    },
    {
      description:
        'a candidate contest with the same district, title and seats and no term or party',
      existing: { ...mayor, termDescription: undefined },
      conflict: {
        ...mayor,
        id: 'mayor-2',
        termDescription: undefined,
        candidates: [],
      },
      error: 'duplicate-contest',
    },
    {
      description: 'a ballot measure with the same district and title',
      existing: measure,
      conflict: {
        ...measure,
        id: 'measure-2',
        options: [
          { id: 'measure-2-yes', label: 'Yes' },
          { id: 'measure-2-no', label: 'No' },
        ],
      },
      error: 'duplicate-contest',
    },
    {
      description: 'candidates with the same names',
      existing: council,
      conflict: {
        ...mayor,
        candidates: [
          mayor.candidates[1]!,
          { ...mayor.candidates[1]!, id: 'candidate-5' },
        ],
      },
      error: 'duplicate-candidate',
    },
    {
      description: 'options with the same label',
      existing: council,
      conflict: {
        ...measure,
        options: [
          { id: 'measure-yes', label: 'Yes' },
          { id: 'measure-no', label: 'Yes' },
        ],
      },
      error: 'duplicate-option',
    },
  ] as const)(
    'rejects $description as $error without saving',
    ({ existing, conflict, error }) => {
      const store = setUpStore();
      for (const contest of [existing, otherMeasure]) {
        store.electionDefinition
          .createContest({ electionId, newContest: contest })
          .unsafeUnwrap();
      }
      const before = store.electionDefinition.listContests(electionId);

      expect(
        store.electionDefinition.createContest({
          electionId,
          newContest: conflict,
        })
      ).toEqual(err(error));
      expect(store.electionDefinition.listContests(electionId)).toEqual(before);
    }
  );

  test('edits are checked for duplicates without saving', () => {
    const store = setUpStore();
    for (const contest of [mayor, council, measure]) {
      store.electionDefinition
        .createContest({ electionId, newContest: contest })
        .unsafeUnwrap();
    }
    const before = store.electionDefinition.listContests(electionId);

    expect(
      store.electionDefinition.updateContest({
        electionId,
        updatedContest: { ...mayor, id: council.id, candidates: [] },
      })
    ).toEqual(err('duplicate-contest'));
    expect(
      store.electionDefinition.updateContest({
        electionId,
        updatedContest: {
          ...council,
          candidates: [
            council.candidates[0]!,
            { ...council.candidates[0]!, id: 'candidate-5' },
          ],
        },
      })
    ).toEqual(err('duplicate-candidate'));
    expect(
      store.electionDefinition.updateContest({
        electionId,
        updatedContest: {
          ...measure,
          options: [
            { id: 'measure-yes', label: 'No' },
            { id: 'measure-no', label: 'No' },
          ],
        },
      })
    ).toEqual(err('duplicate-option'));
    expect(store.electionDefinition.listContests(electionId)).toEqual(before);
  });

  test('contests that differ only by term, seats or party are allowed', () => {
    const store = setUpStore();
    const variants: CandidateContest[] = [
      { ...mayor, candidates: [] },
      { ...mayor, id: 'mayor-2', termDescription: undefined, candidates: [] },
      { ...mayor, id: 'mayor-3', seats: 2, candidates: [] },
      { ...mayor, id: 'mayor-4', partyId: democrats.id, candidates: [] },
    ];
    for (const contest of variants) {
      expect(
        store.electionDefinition.createContest({
          electionId,
          newContest: contest,
        })
      ).toEqual(ok());
    }
    expect(store.electionDefinition.listContests(electionId)).toHaveLength(4);
  });

  test('rejects invalid, unknown and conflicting contests', () => {
    const store = setUpStore();
    store.electionDefinition
      .createContest({ electionId, newContest: mayor })
      .unsafeUnwrap();
    const before = store.electionDefinition.listContests(electionId);

    expect(() =>
      store.electionDefinition.createContest({
        electionId,
        newContest: { ...council, title: '' },
      })
    ).toThrow();
    expect(() =>
      store.electionDefinition.createContest({
        electionId,
        newContest: { ...council, id: mayor.id },
      })
    ).toThrow();
    expect(() =>
      store.electionDefinition.createContest({
        electionId,
        newContest: { ...council, districtId: 'missing' },
      })
    ).toThrow();
    expect(() =>
      store.electionDefinition.createContest({
        electionId,
        newContest: {
          id: 'straight-party',
          type: 'straight-party',
          title: 'Straight Party',
          districtId: 'district-1',
          optionIds: [democrats.id],
        },
      })
    ).toThrow('Straight party contests are not supported');
    expect(() =>
      store.electionDefinition.updateContest({
        electionId,
        updatedContest: council,
      })
    ).toThrow('Contest not found');
    expect(() =>
      store.electionDefinition.updateContest({
        electionId: 'other',
        updatedContest: mayor,
      })
    ).toThrow('Contest not found');
    expect(() =>
      store.electionDefinition.deleteContest({
        electionId,
        contestId: council.id,
      })
    ).toThrow('Contest not found');
    expect(store.electionDefinition.listContests(electionId)).toEqual(before);
  });

  test('deleting a district deletes its contests', () => {
    const store = setUpStore();
    for (const contest of [mayor, council, measure]) {
      store.electionDefinition
        .createContest({ electionId, newContest: contest })
        .unsafeUnwrap();
    }

    store.electionDefinition
      .updateDistricts({ electionId, deletedDistrictIds: ['district-1'] })
      .unsafeUnwrap();
    expect(store.electionDefinition.listContests(electionId)).toEqual([
      council,
    ]);
  });

  test('deleting a party removes it from contests and candidates', () => {
    const store = setUpStore();
    for (const contest of [mayor, council]) {
      store.electionDefinition
        .createContest({ electionId, newContest: contest })
        .unsafeUnwrap();
    }

    store.electionDefinition
      .updateParties({ electionId, deletedPartyIds: [democrats.id] })
      .unsafeUnwrap();
    expect(store.electionDefinition.listContests(electionId)).toEqual([
      {
        ...mayor,
        candidates: [
          { ...mayor.candidates[0]!, partyIds: [republicans.id] },
          mayor.candidates[1]!,
        ],
      },
      {
        ...council,
        partyId: undefined,
        candidates: [{ ...council.candidates[0]!, partyIds: undefined }],
      },
    ]);
  });

  test('deleting the election deletes its contests', () => {
    const store = setUpStore();
    store.electionDefinition
      .createContest({ electionId, newContest: mayor })
      .unsafeUnwrap();

    store.electionDefinition.deleteInProgressElection();
    expect(store.electionDefinition.listContests(electionId)).toEqual([]);
  });
});

describe('design precincts', () => {
  const electionId = 'design-election';
  const districts = [
    { id: 'd1', name: 'District 1' },
    { id: 'd2', name: 'District 2' },
    { id: 'd3', name: 'District 3' },
  ];

  function setUpStore(): Store {
    const store = Store.memoryStore(makeTemporaryDirectory());
    store.electionDefinition.createInProgressElection(
      {
        electionId,
        type: 'general',
        primaryType: null,
        date: new DateWithoutTime('2026-11-03'),
        title: '',
        state: 'DEMO',
        jurisdictionName: '',
        seal: '',
        languageCodes: [LanguageCode.ENGLISH],
      },
      DEFAULT_SYSTEM_SETTINGS,
      'VxDefaultBallot'
    );
    store.electionDefinition
      .updateDistricts({
        electionId,
        newDistricts: districts,
      })
      .unsafeUnwrap();
    return store;
  }

  const splitPrecinct: Precinct = {
    id: 'p1',
    name: 'Precinct 1',
    splits: [
      { id: 's10', name: 'Split 10', districtIds: ['d3'] },
      {
        id: 's2',
        name: 'Split 2',
        districtIds: ['d2', 'd1'],
        electionTitleOverride: 'Title Override',
        electionSealOverride: '<svg>seal</svg>',
        clerkSignatureImage: '<svg>signature</svg>',
        clerkSignatureCaption: 'Caption',
      },
    ],
  };

  const listedSplitPrecinct: Precinct = {
    id: 'p1',
    name: 'Precinct 1',
    splits: [
      {
        id: 's2',
        name: 'Split 2',
        districtIds: ['d1', 'd2'],
        electionTitleOverride: 'Title Override',
        electionSealOverride: '<svg>seal</svg>',
        clerkSignatureImage: '<svg>signature</svg>',
        clerkSignatureCaption: 'Caption',
      },
      { id: 's10', name: 'Split 10', districtIds: ['d3'] },
    ],
  };

  test('create, list, update and delete precincts', () => {
    const store = setUpStore();
    expect(store.electionDefinition.listPrecincts(electionId)).toEqual([]);
    expect(
      store.electionDefinition.getRegisteredVoterCounts(electionId)
    ).toEqual({});

    expect(
      store.electionDefinition.createPrecinct({
        electionId,
        newPrecinct: {
          id: 'p10',
          name: 'Precinct 10',
          districtIds: ['d2', 'd1'],
        },
        registeredVoterCounts: { total: 100 },
      })
    ).toEqual(ok());
    expect(
      store.electionDefinition.createPrecinct({
        electionId,
        newPrecinct: splitPrecinct,
        registeredVoterCounts: {
          splits: { s2: { total: 20 }, s10: { total: 30 } },
        },
      })
    ).toEqual(ok());
    expect(
      store.electionDefinition.createPrecinct({
        electionId,
        newPrecinct: { id: 'p2', name: 'Precinct 2', districtIds: [] },
      })
    ).toEqual(ok());

    expect(store.electionDefinition.listPrecincts(electionId)).toEqual([
      listedSplitPrecinct,
      { id: 'p2', name: 'Precinct 2', districtIds: [] },
      { id: 'p10', name: 'Precinct 10', districtIds: ['d1', 'd2'] },
    ]);
    expect(
      store.electionDefinition.getRegisteredVoterCounts(electionId)
    ).toEqual({
      p10: { total: 100 },
      p1: { splits: { s2: { total: 20 }, s10: { total: 30 } } },
    });

    expect(
      store.electionDefinition.updatePrecinct({
        electionId,
        updatedPrecinct: {
          id: 'p1',
          name: 'Precinct 1A',
          districtIds: ['d3'],
        },
        registeredVoterCounts: { total: 50 },
      })
    ).toEqual(ok());
    expect(
      store.electionDefinition.updatePrecinct({
        electionId,
        updatedPrecinct: {
          id: 'p10',
          name: 'Precinct 10',
          splits: [
            { id: 's3', name: 'Split 3', districtIds: ['d1'] },
            { id: 's4', name: 'Split 4', districtIds: ['d2'] },
          ],
        },
        registeredVoterCounts: { splits: { s3: { total: 5 } } },
      })
    ).toEqual(ok());
    expect(
      store.electionDefinition.updatePrecinct({
        electionId,
        updatedPrecinct: { id: 'p2', name: 'Precinct 2', districtIds: ['d1'] },
      })
    ).toEqual(ok());
    expect(store.electionDefinition.listPrecincts(electionId)).toEqual([
      { id: 'p1', name: 'Precinct 1A', districtIds: ['d3'] },
      { id: 'p2', name: 'Precinct 2', districtIds: ['d1'] },
      {
        id: 'p10',
        name: 'Precinct 10',
        splits: [
          { id: 's3', name: 'Split 3', districtIds: ['d1'] },
          { id: 's4', name: 'Split 4', districtIds: ['d2'] },
        ],
      },
    ]);
    expect(
      store.electionDefinition.getRegisteredVoterCounts(electionId)
    ).toEqual({
      p1: { total: 50 },
      p10: { splits: { s3: { total: 5 } } },
    });

    store.electionDefinition.deletePrecinct({ electionId, precinctId: 'p1' });
    expect(
      store.electionDefinition.listPrecincts(electionId).map(({ id }) => id)
    ).toEqual(['p2', 'p10']);
    expect(
      store.electionDefinition.getRegisteredVoterCounts(electionId)
    ).toEqual({
      p10: { splits: { s3: { total: 5 } } },
    });
  });

  test('ignores counts that do not match whether the precinct has splits', () => {
    const store = setUpStore();
    store.electionDefinition
      .createPrecinct({
        electionId,
        newPrecinct: { id: 'p2', name: 'Precinct 2', districtIds: [] },
        registeredVoterCounts: { splits: { s1: { total: 10 } } },
      })
      .unsafeUnwrap();
    store.electionDefinition
      .createPrecinct({
        electionId,
        newPrecinct: splitPrecinct,
        registeredVoterCounts: { total: 10 },
      })
      .unsafeUnwrap();
    expect(
      store.electionDefinition.getRegisteredVoterCounts(electionId)
    ).toEqual({});
  });

  test('duplicate names and split districts roll back the whole write', () => {
    const store = setUpStore();
    const precinct: Precinct = {
      id: 'p2',
      name: 'Precinct 2',
      districtIds: ['d1'],
    };
    store.electionDefinition
      .createPrecinct({ electionId, newPrecinct: precinct })
      .unsafeUnwrap();
    store.electionDefinition
      .createPrecinct({
        electionId,
        newPrecinct: splitPrecinct,
      })
      .unsafeUnwrap();

    expect(
      store.electionDefinition.createPrecinct({
        electionId,
        newPrecinct: { id: 'p3', name: 'Precinct 2', districtIds: [] },
      })
    ).toEqual(err('duplicate-precinct-name'));
    expect(
      store.electionDefinition.updatePrecinct({
        electionId,
        updatedPrecinct: { ...precinct, name: 'Precinct 1' },
        registeredVoterCounts: { total: 10 },
      })
    ).toEqual(err('duplicate-precinct-name'));
    expect(
      store.electionDefinition.updatePrecinct({
        electionId,
        updatedPrecinct: {
          id: 'p2',
          name: 'Precinct 2',
          splits: [
            { id: 's3', name: 'Split', districtIds: ['d1'] },
            { id: 's4', name: 'Split', districtIds: ['d2'] },
          ],
        },
      })
    ).toEqual(err('duplicate-split-name'));
    expect(
      store.electionDefinition.createPrecinct({
        electionId,
        newPrecinct: {
          id: 'p3',
          name: 'Precinct 3',
          splits: [
            { id: 's3', name: 'Split 3', districtIds: ['d1', 'd2'] },
            { id: 's4', name: 'Split 4', districtIds: ['d2', 'd1'] },
          ],
        },
      })
    ).toEqual(err('duplicate-split-districts'));

    expect(store.electionDefinition.listPrecincts(electionId)).toEqual([
      listedSplitPrecinct,
      precinct,
    ]);
    expect(
      store.electionDefinition.getRegisteredVoterCounts(electionId)
    ).toEqual({});
  });

  test('rejects invalid precincts, counts, districts and ids', () => {
    const store = setUpStore();
    store.electionDefinition
      .createPrecinct({
        electionId,
        newPrecinct: { id: 'p1', name: 'Precinct 1', districtIds: [] },
      })
      .unsafeUnwrap();

    expect(() =>
      store.electionDefinition.createPrecinct({
        electionId,
        newPrecinct: { id: 'p2', name: '', districtIds: [] },
      })
    ).toThrow();
    expect(() =>
      store.electionDefinition.createPrecinct({
        electionId,
        newPrecinct: { id: 'p2', name: 'Precinct 2', districtIds: [] },
        registeredVoterCounts: { total: -1 },
      })
    ).toThrow();
    expect(() =>
      store.electionDefinition.createPrecinct({
        electionId,
        newPrecinct: { id: 'p2', name: 'Precinct 2', districtIds: ['missing'] },
      })
    ).toThrow();
    const precinct4: Precinct = {
      id: 'p4',
      name: 'Precinct 4',
      splits: [
        { id: 's2', name: 'Split 1', districtIds: ['d1'] },
        { id: 's4', name: 'Split 2', districtIds: ['d2'] },
      ],
    };
    store.electionDefinition
      .createPrecinct({ electionId, newPrecinct: precinct4 })
      .unsafeUnwrap();
    expect(() =>
      store.electionDefinition.createPrecinct({
        electionId,
        newPrecinct: {
          id: 'p3',
          name: 'Precinct 3',
          splits: [
            { id: 's2', name: 'Split 1', districtIds: ['d1'] },
            { id: 's3', name: 'Split 2', districtIds: ['d2'] },
          ],
        },
      })
    ).toThrow();
    expect(() =>
      store.electionDefinition.updatePrecinct({
        electionId,
        updatedPrecinct: { id: 'missing', name: 'Precinct 2', districtIds: [] },
      })
    ).toThrow('Precinct not found');
    expect(() =>
      store.electionDefinition.deletePrecinct({
        electionId,
        precinctId: 'missing',
      })
    ).toThrow('Precinct not found');
    expect(store.electionDefinition.listPrecincts(electionId)).toEqual([
      { id: 'p1', name: 'Precinct 1', districtIds: [] },
      precinct4,
    ]);
  });

  test('deleting a district removes it from precincts and splits', () => {
    const store = setUpStore();
    store.electionDefinition
      .createPrecinct({
        electionId,
        newPrecinct: {
          id: 'p2',
          name: 'Precinct 2',
          districtIds: ['d1', 'd2'],
        },
      })
      .unsafeUnwrap();
    store.electionDefinition
      .createPrecinct({
        electionId,
        newPrecinct: splitPrecinct,
      })
      .unsafeUnwrap();

    store.electionDefinition
      .updateDistricts({
        electionId,
        deletedDistrictIds: ['d1'],
      })
      .unsafeUnwrap();
    expect(store.electionDefinition.listPrecincts(electionId)).toMatchObject([
      { id: 'p1', splits: [{ districtIds: ['d2'] }, { districtIds: ['d3'] }] },
      { id: 'p2', districtIds: ['d2'] },
    ]);
  });

  test('deleting the election deletes its precincts', () => {
    const store = setUpStore();
    store.electionDefinition
      .createPrecinct({
        electionId,
        newPrecinct: splitPrecinct,
        registeredVoterCounts: { splits: { s2: { total: 20 } } },
      })
      .unsafeUnwrap();

    store.electionDefinition.deleteInProgressElection();
    expect(store.electionDefinition.listPrecincts(electionId)).toEqual([]);
    expect(
      store.electionDefinition.getRegisteredVoterCounts(electionId)
    ).toEqual({});
  });
});

describe('design polling places', () => {
  const electionId = 'design-election';

  function setUpStore(): Store {
    const store = Store.memoryStore(makeTemporaryDirectory());
    store.electionDefinition.createInProgressElection(
      {
        electionId,
        type: 'general',
        primaryType: null,
        date: new DateWithoutTime('2026-11-03'),
        title: '',
        state: 'DEMO',
        jurisdictionName: '',
        seal: '',
        languageCodes: [LanguageCode.ENGLISH],
      },
      DEFAULT_SYSTEM_SETTINGS,
      'VxDefaultBallot'
    );
    for (const precinct of [
      { id: 'p1', name: 'Precinct 1', districtIds: [] },
      { id: 'p2', name: 'Precinct 2', districtIds: [] },
    ]) {
      store.electionDefinition
        .createPrecinct({ electionId, newPrecinct: precinct })
        .unsafeUnwrap();
    }
    return store;
  }

  const electionDay10: PollingPlace = {
    id: 'place-1',
    name: 'Place 10',
    precincts: { p2: { type: 'whole' }, p1: { type: 'whole' } },
    type: 'election_day',
  };
  const electionDay2: PollingPlace = {
    id: 'place-2',
    name: 'Place 2',
    precincts: {},
    type: 'election_day',
  };
  const absentee: PollingPlace = {
    id: 'place-3',
    name: 'Place 10',
    precincts: { p1: { type: 'whole' } },
    type: 'absentee',
  };

  test('set, list and delete polling places', () => {
    const store = setUpStore();
    expect(store.electionDefinition.listPollingPlaces(electionId)).toEqual([]);

    for (const place of [electionDay10, electionDay2, absentee]) {
      expect(
        store.electionDefinition.setPollingPlace({ electionId, place })
      ).toEqual(ok());
    }
    expect(store.electionDefinition.listPollingPlaces(electionId)).toEqual([
      absentee,
      electionDay2,
      electionDay10,
    ]);

    const updatedPlace: PollingPlace = {
      ...electionDay10,
      name: 'Place 1',
      precincts: { p2: { type: 'whole' } },
      type: 'early_voting',
    };
    expect(
      store.electionDefinition.setPollingPlace({
        electionId,
        place: updatedPlace,
      })
    ).toEqual(ok());
    expect(store.electionDefinition.listPollingPlaces(electionId)).toEqual([
      absentee,
      updatedPlace,
      electionDay2,
    ]);

    store.electionDefinition.deletePollingPlace({
      electionId,
      id: absentee.id,
    });
    expect(store.electionDefinition.listPollingPlaces(electionId)).toEqual([
      updatedPlace,
      electionDay2,
    ]);
  });

  test('polling places with a duplicate name and type are not saved', () => {
    const store = setUpStore();
    for (const place of [electionDay10, electionDay2]) {
      store.electionDefinition
        .setPollingPlace({ electionId, place })
        .unsafeUnwrap();
    }

    expect(
      store.electionDefinition.setPollingPlace({
        electionId,
        place: { ...electionDay2, id: 'place-4' },
      })
    ).toEqual(err('duplicate-name'));
    expect(
      store.electionDefinition.setPollingPlace({
        electionId,
        place: { ...electionDay2, name: electionDay10.name },
      })
    ).toEqual(err('duplicate-name'));
    expect(store.electionDefinition.listPollingPlaces(electionId)).toEqual([
      electionDay2,
      electionDay10,
    ]);
  });

  test('polling places with unknown precincts are not saved', () => {
    const store = setUpStore();
    store.electionDefinition
      .setPollingPlace({ electionId, place: electionDay10 })
      .unsafeUnwrap();

    expect(
      store.electionDefinition.setPollingPlace({
        electionId,
        place: {
          ...electionDay10,
          precincts: { p1: { type: 'whole' }, missing: { type: 'whole' } },
        },
      })
    ).toEqual(err('invalid-precinct'));
    expect(store.electionDefinition.listPollingPlaces(electionId)).toEqual([
      electionDay10,
    ]);
  });

  test('partial precinct coverage is not supported', () => {
    const store = setUpStore();
    expect(() =>
      store.electionDefinition.setPollingPlace({
        electionId,
        place: {
          ...electionDay10,
          precincts: { p1: { type: 'partial', splitIds: ['s1'] } },
        },
      })
    ).toThrow('Partial precinct coverage is not supported');
    expect(store.electionDefinition.listPollingPlaces(electionId)).toEqual([]);
  });

  test('deleting an unknown polling place fails', () => {
    const store = setUpStore();
    expect(() =>
      store.electionDefinition.deletePollingPlace({ electionId, id: 'missing' })
    ).toThrow('Polling place not found');
  });

  test('polling places for an unknown election are not saved', () => {
    const store = setUpStore();
    expect(() =>
      store.electionDefinition.setPollingPlace({
        electionId: 'missing',
        place: electionDay2,
      })
    ).toThrow();
    expect(store.electionDefinition.listPollingPlaces('missing')).toEqual([]);
  });

  test('deleting a precinct removes it from polling places', () => {
    const store = setUpStore();
    store.electionDefinition
      .setPollingPlace({ electionId, place: electionDay10 })
      .unsafeUnwrap();

    store.electionDefinition.deletePrecinct({ electionId, precinctId: 'p1' });
    expect(store.electionDefinition.listPollingPlaces(electionId)).toEqual([
      { ...electionDay10, precincts: { p2: { type: 'whole' } } },
    ]);
  });

  test('creating a precinct can also create a polling place for it', () => {
    const store = setUpStore();
    store.electionDefinition
      .setPollingPlace({ electionId, place: electionDay2 })
      .unsafeUnwrap();
    const generatedPlace: PollingPlace = {
      id: 'place-4',
      name: 'Precinct 3',
      precincts: { p3: { type: 'whole' } },
      type: 'election_day',
    };

    expect(
      store.electionDefinition.createPrecinct(
        {
          electionId,
          newPrecinct: { id: 'p3', name: 'Precinct 3', districtIds: [] },
        },
        generatedPlace
      )
    ).toEqual(ok());
    expect(
      store.electionDefinition.createPrecinct(
        {
          electionId,
          newPrecinct: { id: 'p4', name: 'Place 2', districtIds: [] },
        },
        {
          id: 'place-5',
          name: 'Place 2',
          precincts: { p4: { type: 'whole' } },
          type: 'election_day',
        }
      )
    ).toEqual(ok());
    expect(
      store.electionDefinition.createPrecinct(
        {
          electionId,
          newPrecinct: { id: 'p5', name: 'Precinct 1', districtIds: [] },
        },
        {
          id: 'place-6',
          name: 'Precinct 1',
          precincts: { p5: { type: 'whole' } },
          type: 'election_day',
        }
      )
    ).toEqual(err('duplicate-precinct-name'));

    expect(store.electionDefinition.listPollingPlaces(electionId)).toEqual([
      electionDay2,
      generatedPlace,
    ]);
    expect(
      store.electionDefinition.listPrecincts(electionId).map((p) => p.id)
    ).toEqual(['p4', 'p1', 'p2', 'p3']);
  });

  test('deleting the election deletes its polling places', () => {
    const store = setUpStore();
    store.electionDefinition
      .setPollingPlace({ electionId, place: electionDay10 })
      .unsafeUnwrap();

    store.electionDefinition.deleteInProgressElection();
    expect(store.electionDefinition.listPollingPlaces(electionId)).toEqual([]);
  });
});
