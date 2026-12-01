import { createHash } from 'node:crypto';
import { beforeEach, expect, test, vi } from 'vitest';
import { mockBaseLogger } from '@votingworks/logging';
import {
  BallotType,
  DEFAULT_SYSTEM_SETTINGS,
  type ElectionDefinitionWithData,
  ElectionPackageFileName,
  type ElectionPackageMetadata,
  type ElectionRegisteredVoterCountsByParty,
  type ElectionRegisteredVoterCounts,
  type EncodedBallotEntry,
  type InsertedSmartCardAuth,
  LATEST_METADATA,
  SYSTEM_LIMITS,
  type SystemLimitViolation,
  type SystemLimits,
  type SystemSettings,
  type UiStringAudioClips,
  type UiStringAudioIdsPackage,
  type UiStringsPackage,
  constructElectionKey,
  safeParseElection,
  safeParseSystemSettings,
  testCdfBallotDefinition,
} from '@votingworks/types';
import {
  mockElectionManagerUser,
  mockPollWorkerUser,
  mockSessionExpiresAt,
  zipFile,
  parseElectionDefinition,
  asStoredElectionDefinition,
} from '@votingworks/test-utils';
import {
  electionTwoPartyPrimaryFixtures,
  electionFamousNames2021Fixtures,
  makeTemporaryDirectory,
  systemSettings,
  electionGridLayoutNewHampshireTestBallotFixtures,
  readElectionGeneralDefinition,
  makeTemporaryFile,
} from '@votingworks/fixtures';
import {
  assert,
  assertDefined,
  err,
  fail,
  iter,
  ok,
  range,
  type Result,
  typedAs,
} from '@votingworks/basics';
import {
  CONFIGURATION_PACKAGE_FOLDER,
  LEGACY_CONFIGURATION_PACKAGE_FOLDER,
  BooleanEnvironmentVariableName,
  generateElectionBasedSubfolderName,
  getFeatureFlagMock,
} from '@votingworks/utils';
import {
  authenticateArtifactUsingSignatureFile,
  mockSigningMachineCertFields,
} from '@votingworks/auth';
import { join } from 'node:path';
import * as fs from 'node:fs';
import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';
import { writeMockFileTree } from '@votingworks/usb-drive';
import {
  createElectionPackageZipArchive,
  mockElectionPackageFileTree,
} from './test_utils.ts';
import {
  type ElectionPackageZip,
  type ParsedElectionPackageWithHash,
  readElectionPackageFromBuffer,
  readElectionPackageFromFile,
  readSignedElectionPackageFromDirectory,
  streamElectionPackageAudioClips,
  streamElectionPackageBallots,
} from './election_package_io.ts';

const mockFeatureFlagger = getFeatureFlagMock();

vi.mock(
  import('@votingworks/auth'),
  async (importActual): Promise<typeof import('@votingworks/auth')> => ({
    ...(await importActual()),
    authenticateArtifactUsingSignatureFile: vi.fn(),
  })
);

vi.mock(
  import('@votingworks/utils'),
  async (importActual): Promise<typeof import('@votingworks/utils')> => ({
    ...(await importActual()),
    isFeatureFlagEnabled: (flag) => mockFeatureFlagger.isEnabled(flag),
  })
);

beforeEach(() => {
  vi.mocked(authenticateArtifactUsingSignatureFile).mockResolvedValue(
    ok(mockSigningMachineCertFields())
  );
  mockFeatureFlagger.resetFeatureFlags();
});

function assertFilesCreatedInOrder(
  directory: string,
  relativeFilePaths: string[]
) {
  // Ensure our mock actually created the files in the order we expect (the
  // order of the keys in the object above)
  const filesWithStats = relativeFilePaths.map((relativeFilePath) =>
    fs.statSync(join(directory, relativeFilePath))
  );
  for (let i = 0; i < filesWithStats.length - 1; i += 1) {
    expect(filesWithStats[i]!.ctime.getTime()).toBeLessThan(
      filesWithStats[i + 1]!.ctime.getTime()
    );
  }
}

// Election packages require metadata.json, systemSettings.json, and
// appStrings.json; inject empty/default versions so tests that build raw zips
// stay valid. Audio files are optional and omitted by default. Override or add
// via `contents` (or use zipFile directly to omit a required file and exercise
// a missing-file error).
function electionPackageZip(
  contents: Record<string, Buffer | string>
): Promise<Buffer> {
  return zipFile({
    [ElectionPackageFileName.METADATA]: JSON.stringify(LATEST_METADATA),
    [ElectionPackageFileName.SYSTEM_SETTINGS]: JSON.stringify(
      DEFAULT_SYSTEM_SETTINGS
    ),
    [ElectionPackageFileName.APP_STRINGS]: JSON.stringify({}),
    ...contents,
  });
}

test('readElectionPackageFromFile reads an election package without system settings from a file', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
  });
  const file = makeTemporaryFile({ content: pkg });
  const fileContents = fs.readFileSync(file);
  expect(
    (await readElectionPackageFromFile(file)).unsafeUnwrap()
  ).toEqual<ParsedElectionPackageWithHash>({
    electionPackage: {
      electionDefinition: asStoredElectionDefinition(electionDefinition),
      metadata: LATEST_METADATA,
      uiStringAudioIds: {},
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
      uiStrings: electionDefinition.election.ballotStrings,
    },
    electionPackageHash: createHash('sha256')
      .update(fileContents)
      .digest('hex'),
  });
});

test('readElectionPackageFromFile reads an election package with system settings from a file', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
    [ElectionPackageFileName.SYSTEM_SETTINGS]: JSON.stringify(
      typedAs<SystemSettings>(DEFAULT_SYSTEM_SETTINGS)
    ),
  });
  const file = makeTemporaryFile({ content: pkg });
  const fileContents = fs.readFileSync(file);
  expect(
    (await readElectionPackageFromFile(file)).unsafeUnwrap()
  ).toEqual<ParsedElectionPackageWithHash>({
    electionPackage: {
      electionDefinition: asStoredElectionDefinition(electionDefinition),
      metadata: LATEST_METADATA,
      uiStringAudioIds: {},
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
      uiStrings: electionDefinition.election.ballotStrings,
    },
    electionPackageHash: createHash('sha256')
      .update(fileContents)
      .digest('hex'),
  });
});

test('read from file - SystemSettings.splitElectionDefinition = true', async () => {
  const fixtures = electionGridLayoutNewHampshireTestBallotFixtures;
  const { election, electionData } = fixtures.readElectionDefinition();

  const settings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    splitElectionDefinition: true,
  };

  const ballotPositionsJsonl = 'content irrelevant\n'.repeat(10);
  const candidateOrderingsJsonl = 'also irrelevant\n'.repeat(10);
  const ballotHash = createHash('sha256')
    .update(sha256Hex(electionData))
    .update(sha256Hex(ballotPositionsJsonl))
    .update(sha256Hex(candidateOrderingsJsonl))
    .digest('hex');

  const electionDefinition: ElectionDefinitionWithData = {
    ballotHash,
    election,
    electionData,
  };

  const zipPath = makeTemporaryFile({
    content: await electionPackageZip({
      [ElectionPackageFileName.BALLOT_POSITIONS]: ballotPositionsJsonl,
      [ElectionPackageFileName.CANDIDATE_ORDERINGS]: candidateOrderingsJsonl,
      [ElectionPackageFileName.ELECTION]: electionData,
      [ElectionPackageFileName.SYSTEM_SETTINGS]: JSON.stringify(settings),
    }),
  });

  const res = await readElectionPackageFromFile(zipPath);
  expect(res).toEqual<Result<ParsedElectionPackageWithHash, unknown>>(
    ok({
      electionPackage: {
        electionDefinition: asStoredElectionDefinition(electionDefinition),
        metadata: LATEST_METADATA,
        uiStringAudioIds: {},
        systemSettings: settings,
        uiStrings: election.ballotStrings,
      },
      electionPackageHash: createHash('sha256')
        .update(fs.readFileSync(zipPath))
        .digest('hex'),
    })
  );
});

test('read from file - error when ballot hash input file is required, but missing', async () => {
  const fixtures = electionGridLayoutNewHampshireTestBallotFixtures;
  const { electionData } = fixtures.readElectionDefinition();

  const settings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    splitElectionDefinition: true,
  };

  const zipPath = makeTemporaryFile({
    content: await electionPackageZip({
      [ElectionPackageFileName.ELECTION]: electionData,
      [ElectionPackageFileName.SYSTEM_SETTINGS]: JSON.stringify(settings),
    }),
  });

  const expected = err({
    type: 'invalid-zip',
    message: expect.stringContaining(ElectionPackageFileName.BALLOT_POSITIONS),
  });
  expect(await readElectionPackageFromFile(zipPath)).toEqual(expected);
});

test('readElectionPackageFromFile loads available ui strings', async () => {
  const electionDefinition = readElectionGeneralDefinition();
  const appStrings: UiStringsPackage = {
    en: {
      foo: 'bar',
      deeply: { nested: 'value' },
    },
    'zh-Hant': {
      foo: 'bar_zh',
      deeply: { nested: 'value_zh' },
    },
  };

  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
    [ElectionPackageFileName.APP_STRINGS]: JSON.stringify(appStrings),
  });
  const file = makeTemporaryFile({ content: pkg });

  const expectedElectionStrings = electionDefinition.election.ballotStrings;
  const expectedUiStrings: UiStringsPackage = {
    en: {
      ...assertDefined(appStrings['en']),
      ...assertDefined(expectedElectionStrings['en']),
    },
    'zh-Hans': {
      ...assertDefined(expectedElectionStrings['zh-Hans']),
    },
    'zh-Hant': {
      ...assertDefined(appStrings['zh-Hant']),
      ...assertDefined(expectedElectionStrings['zh-Hant']),
    },
    'es-US': {
      ...assertDefined(expectedElectionStrings['es-US']),
    },
  };

  expect(
    (await readElectionPackageFromFile(file)).unsafeUnwrap()
  ).toEqual<ParsedElectionPackageWithHash>({
    electionPackage: {
      electionDefinition: asStoredElectionDefinition(electionDefinition),
      metadata: LATEST_METADATA,
      uiStringAudioIds: {},
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
      uiStrings: expectedUiStrings,
    },
    electionPackageHash: expect.any(String),
  });
});

test('readElectionPackageFromFile loads election strings from CDF', async () => {
  const testCdfElectionData = Buffer.from(
    JSON.stringify(testCdfBallotDefinition)
  );
  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: testCdfElectionData,
  });
  const file = makeTemporaryFile({ content: pkg });

  const expectedCdfStrings = safeParseElection(
    testCdfBallotDefinition
  ).unsafeUnwrap().ballotStrings;
  expect(
    (await readElectionPackageFromFile(file)).unsafeUnwrap()
  ).toEqual<ParsedElectionPackageWithHash>({
    electionPackage: {
      electionDefinition: asStoredElectionDefinition(
        parseElectionDefinition(testCdfElectionData)
      ),
      metadata: LATEST_METADATA,
      uiStringAudioIds: {},
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
      uiStrings: expectedCdfStrings,
    },
    electionPackageHash: expect.any(String),
  });
});

test('readElectionPackageFromFile loads UI string audio IDs', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const { electionData } = electionDefinition;

  const audioIds: UiStringAudioIdsPackage = {
    en: {
      foo: ['123', 'abc'],
      deeply: { nested: ['321', 'cba'] },
    },
    'zh-Hant': {
      foo: ['456', 'def'],
      deeply: { nested: ['654', 'fed'] },
    },
  };

  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: electionData,
    [ElectionPackageFileName.AUDIO_IDS]: JSON.stringify(audioIds),
  });
  const file = makeTemporaryFile({ content: pkg });

  const expectedAudioIds: UiStringAudioIdsPackage = {
    en: {
      ...assertDefined(audioIds['en']),
    },
    'zh-Hant': {
      ...assertDefined(audioIds['zh-Hant']),
    },
  };

  expect(
    (await readElectionPackageFromFile(file)).unsafeUnwrap()
  ).toEqual<ParsedElectionPackageWithHash>({
    electionPackage: {
      electionDefinition: asStoredElectionDefinition(electionDefinition),
      metadata: LATEST_METADATA,
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
      uiStrings: electionDefinition.election.ballotStrings,
      uiStringAudioIds: expectedAudioIds,
    },
    electionPackageHash: expect.any(String),
  });
});

test('readElectionPackageFromFile ignores ballots and audio clips entries', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const { electionData } = electionDefinition;

  const audioClips: UiStringAudioClips = [
    { dataBase64: 'AABC==', id: 'a1b2c3', languageCode: 'en' },
  ];
  const ballots: EncodedBallotEntry[] = [
    {
      ballotStyleId: '1_en',
      precinctId: 'precinct_1',
      ballotType: BallotType.Precinct,
      ballotMode: 'official',
      encodedBallot: 'ABC==',
    },
  ];

  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: electionData,
    [ElectionPackageFileName.AUDIO_CLIPS]: audioClips
      .map((clip) => JSON.stringify(clip))
      .join('\n'),
    [ElectionPackageFileName.BALLOTS]: ballots
      .map((ballot) => JSON.stringify(ballot))
      .join('\n'),
    // Directory entries (created for the nested path) should be ignored
    'nested/extra.txt': 'not an election package file',
  });
  const file = makeTemporaryFile({ content: pkg });

  expect(
    (await readElectionPackageFromFile(file)).unsafeUnwrap()
  ).toEqual<ParsedElectionPackageWithHash>({
    electionPackage: {
      electionDefinition: asStoredElectionDefinition(electionDefinition),
      metadata: LATEST_METADATA,
      uiStringAudioIds: {},
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
      uiStrings: electionDefinition.election.ballotStrings,
    },
    electionPackageHash: expect.any(String),
  });
});

test('readElectionPackageFromBuffer parses registered voter counts', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const { electionData } = electionDefinition;

  const audioClips: UiStringAudioClips = [
    { dataBase64: 'AABC==', id: 'a1b2c3', languageCode: 'en' },
  ];
  const ballots: EncodedBallotEntry[] = [
    {
      ballotStyleId: '1_en',
      precinctId: 'precinct_1',
      ballotType: BallotType.Precinct,
      ballotMode: 'official',
      encodedBallot: 'ABC==',
    },
  ];
  const registeredVoterCounts: ElectionRegisteredVoterCounts = {
    precinct_1: 100,
  };

  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: electionData,
    [ElectionPackageFileName.AUDIO_CLIPS]: audioClips
      .map((clip) => JSON.stringify(clip))
      .join('\n'),
    [ElectionPackageFileName.BALLOTS]: ballots
      .map((ballot) => JSON.stringify(ballot))
      .join('\n'),
    [ElectionPackageFileName.REGISTERED_VOTER_COUNTS]: JSON.stringify(
      registeredVoterCounts
    ),
  });

  expect(
    (await readElectionPackageFromBuffer(pkg)).unsafeUnwrap()
  ).toEqual<ParsedElectionPackageWithHash>({
    electionPackage: {
      electionDefinition: asStoredElectionDefinition(electionDefinition),
      metadata: LATEST_METADATA,
      uiStringAudioIds: {},
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
      uiStrings: electionDefinition.election.ballotStrings,
      registeredVoterCounts,
    },
    electionPackageHash: createHash('sha256').update(pkg).digest('hex'),
  });
});

test('readElectionPackageFromBuffer parses registered voter counts broken out by party', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const [precinct1, precinct2] = electionDefinition.election.precincts;
  const [party1, party2] = electionDefinition.election.parties;
  const registeredVoterCounts: ElectionRegisteredVoterCountsByParty = {
    [precinct1!.id]: {
      total: 35,
      byParty: { [party1!.id]: 10, [party2!.id]: 20 },
      nonpartisan: 5,
    },
    [precinct2!.id]: {
      splits: {
        'split-1': {
          total: 30,
          byParty: { [party1!.id]: 10, [party2!.id]: 20 },
        },
        'split-2': { total: 40 },
        'split-3': { total: 50 },
      },
    },
  };

  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
    [ElectionPackageFileName.REGISTERED_VOTER_COUNTS_BY_PARTY]: JSON.stringify(
      registeredVoterCounts
    ),
  });

  expect(
    (await readElectionPackageFromBuffer(pkg)).unsafeUnwrap().electionPackage
      .registeredVoterCountsByParty
  ).toEqual(registeredVoterCounts);
});

test('readElectionPackageFromBuffer rejects party counts that do not sum to the total', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const [precinct1] = electionDefinition.election.precincts;
  const [party1, party2] = electionDefinition.election.parties;

  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
    [ElectionPackageFileName.REGISTERED_VOTER_COUNTS_BY_PARTY]: JSON.stringify({
      [precinct1!.id]: {
        total: 40,
        byParty: { [party1!.id]: 10, [party2!.id]: 20 },
        nonpartisan: 5,
      },
    }),
  });

  expect(await readElectionPackageFromBuffer(pkg)).toEqual(
    err({
      type: 'invalid-zip',
      message: expect.stringContaining(
        'Party and nonpartisan counts must sum to the total'
      ),
    })
  );
});

test('readElectionPackageFromBuffer ignores unknown keys in registered voter counts broken out by party', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
    [ElectionPackageFileName.REGISTERED_VOTER_COUNTS_BY_PARTY]: JSON.stringify({
      precinct_1: { total: 100, futureField: 1 },
    }),
  });

  expect(
    (await readElectionPackageFromBuffer(pkg)).unsafeUnwrap().electionPackage
      .registeredVoterCountsByParty
  ).toEqual({ precinct_1: { total: 100 } });
});

test('readElectionPackageFromBuffer rejects objects in the plain-number registered voter counts file', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
    [ElectionPackageFileName.REGISTERED_VOTER_COUNTS]: JSON.stringify({
      precinct_1: { total: 100 },
    }),
  });

  expect(await readElectionPackageFromBuffer(pkg)).toEqual(
    err({ type: 'invalid-zip', message: expect.any(String) })
  );
});

test('readElectionPackageFromBuffer parses both registered voter counts files independently', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
    [ElectionPackageFileName.REGISTERED_VOTER_COUNTS]: JSON.stringify({
      precinct_1: 100,
    }),
    [ElectionPackageFileName.REGISTERED_VOTER_COUNTS_BY_PARTY]: JSON.stringify({
      precinct_1: { total: 200 },
    }),
  });

  const { electionPackage } = (
    await readElectionPackageFromBuffer(pkg)
  ).unsafeUnwrap();
  expect(electionPackage.registeredVoterCounts).toEqual({ precinct_1: 100 });
  expect(electionPackage.registeredVoterCountsByParty).toEqual({
    precinct_1: { total: 200 },
  });
});

test('readElectionPackageFromBuffer errors when given an invalid zip', async () => {
  expect(
    await readElectionPackageFromBuffer(Buffer.from('not a zip file'))
  ).toEqual(
    err({
      type: 'invalid-zip',
      message: expect.stringContaining('central directory'),
    })
  );
});

test('readElectionPackageFromFile reads metadata', async () => {
  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const { electionData } = electionDefinition;
  const metadata: ElectionPackageMetadata = LATEST_METADATA;

  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: electionData,
    [ElectionPackageFileName.METADATA]: JSON.stringify(metadata),
  });
  const file = makeTemporaryFile({ content: pkg });

  expect(
    (await readElectionPackageFromFile(file)).unsafeUnwrap()
  ).toEqual<ParsedElectionPackageWithHash>({
    electionPackage: {
      electionDefinition: asStoredElectionDefinition(electionDefinition),
      metadata,
      systemSettings: DEFAULT_SYSTEM_SETTINGS,
      uiStringAudioIds: {},
      uiStrings: electionDefinition.election.ballotStrings,
    },
    electionPackageHash: expect.any(String),
  });
});

test('readElectionPackageFromFile errors when an election.json is not present', async () => {
  const pkg = await electionPackageZip({});
  const file = makeTemporaryFile({ content: pkg });
  expect(await readElectionPackageFromFile(file)).toEqual(
    err({
      type: 'invalid-zip',
      message:
        "Error: election package does not have a file called 'election.json'",
    })
  );
});

test('readElectionPackageFromFile errors throws when given an invalid zip file', async () => {
  const file = makeTemporaryFile({ content: Buffer.from('not a zip file') });
  expect(await readElectionPackageFromFile(file)).toEqual(
    err({
      type: 'invalid-zip',
      message: expect.stringContaining('Error'),
    })
  );
});

test('readElectionPackageFromFile errors when given an invalid election', async () => {
  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]: 'not a valid election',
  });
  const file = makeTemporaryFile({ content: pkg });

  expect(await readElectionPackageFromFile(file)).toEqual(
    err({
      type: 'invalid-election',
      message: expect.stringMatching(/JSON/i),
    })
  );
});

function electionJsonWithInvalidUtf8(): Buffer {
  const election =
    electionGridLayoutNewHampshireTestBallotFixtures.readElection();
  const [before, after] = JSON.stringify({
    ...election,
    title: 'PLACEHOLDER',
  }).split('PLACEHOLDER');
  return Buffer.concat([
    Buffer.from(assertDefined(before)),
    Buffer.from([0xff]),
    Buffer.from(assertDefined(after)),
  ]);
}

function electionJsonWithByteOrderMark(): Buffer {
  const { electionData } =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  return Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from(electionData),
  ]);
}

test.each([
  {
    description: 'file, invalid UTF-8',
    electionJson: electionJsonWithInvalidUtf8,
    read: (pkg: Buffer) =>
      readElectionPackageFromFile(makeTemporaryFile({ content: pkg })),
    message: /not valid/i,
  },
  {
    description: 'buffer, invalid UTF-8',
    electionJson: electionJsonWithInvalidUtf8,
    read: readElectionPackageFromBuffer,
    message: /not valid/i,
  },
  {
    description: 'file, byte order mark',
    electionJson: electionJsonWithByteOrderMark,
    read: (pkg: Buffer) =>
      readElectionPackageFromFile(makeTemporaryFile({ content: pkg })),
    message: /JSON/,
  },
  {
    description: 'buffer, byte order mark',
    electionJson: electionJsonWithByteOrderMark,
    read: readElectionPackageFromBuffer,
    message: /JSON/,
  },
])(
  'rejects an election.json that is not exactly its own UTF-8 text ($description)',
  async ({ electionJson, read, message }) => {
    const pkg = await electionPackageZip({
      [ElectionPackageFileName.ELECTION]: electionJson(),
    });

    expect(await read(pkg)).toEqual(
      err({ type: 'invalid-election', message: expect.stringMatching(message) })
    );
  }
);

test('readElectionPackageFromFile errors when given invalid system settings', async () => {
  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]:
      electionGridLayoutNewHampshireTestBallotFixtures.electionJson.asText(),
    [ElectionPackageFileName.SYSTEM_SETTINGS]: 'not a valid system settings',
  });
  const file = makeTemporaryFile({ content: pkg });

  expect(await readElectionPackageFromFile(file)).toEqual(
    err({
      type: 'invalid-system-settings',
      message: expect.stringMatching(/JSON/i),
    })
  );
});

test('readElectionPackageFromFile errors when given invalid metadata', async () => {
  const pkg = await electionPackageZip({
    [ElectionPackageFileName.ELECTION]:
      electionGridLayoutNewHampshireTestBallotFixtures.electionJson.asText(),
    [ElectionPackageFileName.METADATA]: 'asdf',
  });
  const file = makeTemporaryFile({ content: pkg });

  expect(await readElectionPackageFromFile(file)).toEqual(
    err({
      type: 'invalid-metadata',
      message: expect.stringMatching(/JSON/i),
    })
  );
});

test.each([
  ElectionPackageFileName.METADATA,
  ElectionPackageFileName.SYSTEM_SETTINGS,
  ElectionPackageFileName.APP_STRINGS,
])(
  'readElectionPackageFromFile errors when %s is missing',
  async (missingFile) => {
    const electionDefinition =
      electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
    const allFiles: Record<string, Buffer | string> = {
      [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
      [ElectionPackageFileName.METADATA]: JSON.stringify(LATEST_METADATA),
      [ElectionPackageFileName.SYSTEM_SETTINGS]: JSON.stringify(
        DEFAULT_SYSTEM_SETTINGS
      ),
      [ElectionPackageFileName.APP_STRINGS]: JSON.stringify({}),
    };
    delete allFiles[missingFile];
    const file = makeTemporaryFile({ content: await zipFile(allFiles) });

    expect(await readElectionPackageFromFile(file)).toEqual(
      err({
        type: 'invalid-zip',
        message: expect.stringContaining(missingFile),
      })
    );
  }
);

function makeTestBallot(index: number): EncodedBallotEntry {
  return {
    ballotStyleId: '1_en',
    precinctId: 'precinct_1',
    ballotType: BallotType.Precinct,
    ballotMode: 'official',
    encodedBallot: `ballot-${index}`,
  };
}

/**
 * A fake {@link ElectionPackageZip} holding a single JSONL entry, so the
 * streaming helpers can be exercised without building a zip.
 */
function jsonlEntryZip(entryName: string, jsonl: string): ElectionPackageZip {
  return {
    hasEntry: (name) => name === entryName,
    openEntryStream: (name) => {
      assert(name === entryName);
      return Promise.resolve(Readable.from([jsonl], { objectMode: false }));
    },
    readEntryBytes: () => fail('unexpected call to readEntryBytes'),
    readEntryText: () => fail('unexpected call to readEntryText'),
  };
}

function ballotsZip(ballots: EncodedBallotEntry[]): ElectionPackageZip {
  return jsonlEntryZip(
    ElectionPackageFileName.BALLOTS,
    ballots.map((ballot) => `${JSON.stringify(ballot)}\n`).join('')
  );
}

test('streamElectionPackageBallots streams small ballots line by line', async () => {
  const ballots = range(0, 501).map(makeTestBallot);

  const streamOutput = iter(streamElectionPackageBallots(ballotsZip(ballots)));
  expect(await streamOutput.toArray()).toEqual(ballots);
});

test('streamElectionPackageAudioClips streams clips and skips blank lines', async () => {
  const audioClips: UiStringAudioClips = [
    { dataBase64: 'AABC==', id: 'a1b2c3', languageCode: 'en' },
    { dataBase64: 'DDEF==', id: 'd1e2f3', languageCode: 'es-US' },
  ];

  const clips = await iter(
    streamElectionPackageAudioClips(
      jsonlEntryZip(
        ElectionPackageFileName.AUDIO_CLIPS,
        `${audioClips.map((clip) => JSON.stringify(clip)).join('\n\n')}\n`
      )
    )
  ).toArray();

  expect(clips).toEqual(audioClips);
});

test('streamElectionPackageBallots yields nothing for a package without ballots', async () => {
  expect(
    await iter(
      streamElectionPackageBallots({
        hasEntry: () => false,
        openEntryStream: () => fail('unexpected call to openEntryStream'),
        readEntryBytes: () => fail('unexpected call to readEntryBytes'),
        readEntryText: () => fail('unexpected call to readEntryText'),
      })
    ).toArray()
  ).toHaveLength(0);
});

test('streamElectionPackageBallots throws on an invalid ballot line', async () => {
  await expect(
    iter(
      streamElectionPackageBallots(
        jsonlEntryZip(ElectionPackageFileName.BALLOTS, 'not a valid ballot\n')
      )
    ).toArray()
  ).rejects.toThrow();
});

test('readSignedElectionPackageFromDirectory can read an election package from a directory', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;
  const electionKey = constructElectionKey(election);
  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_in',
    user: mockElectionManagerUser({ electionKey }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  const directory = makeTemporaryDirectory();
  writeMockFileTree(
    directory,
    await mockElectionPackageFileTree({
      electionDefinition,
      systemSettings: safeParseSystemSettings(
        systemSettings.asText()
      ).unsafeUnwrap(),
    })
  );

  const { electionPackage } = (
    await readSignedElectionPackageFromDirectory(
      authStatus,
      directory,
      mockBaseLogger({ fn: vi.fn })
    )
  ).unsafeUnwrap();
  expect(electionPackage.electionDefinition).toEqual(
    asStoredElectionDefinition(electionDefinition)
  );
  expect(electionPackage.systemSettings).toEqual(
    safeParseSystemSettings(systemSettings.asText()).unsafeUnwrap()
  );
  expect(authenticateArtifactUsingSignatureFile).toHaveBeenCalledTimes(1);
  expect(authenticateArtifactUsingSignatureFile).toHaveBeenNthCalledWith(1, {
    type: 'election_package',
    filePath: expect.stringContaining(
      '/configuration-packages/test-election-package.zip'
    ),
  });
});

test("readSignedElectionPackageFromDirectory uses default system settings when system settings don't exist in the zip file", async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;
  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  const directory = makeTemporaryDirectory();
  writeMockFileTree(
    directory,
    await mockElectionPackageFileTree({
      electionDefinition,
    })
  );

  const { electionPackage } = (
    await readSignedElectionPackageFromDirectory(
      authStatus,
      directory,
      mockBaseLogger({ fn: vi.fn })
    )
  ).unsafeUnwrap();
  expect(electionPackage.electionDefinition).toEqual(
    asStoredElectionDefinition(electionDefinition)
  );
  expect(electionPackage.systemSettings).toEqual(DEFAULT_SYSTEM_SETTINGS);
});

test('errors if logged-out auth is passed', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_out',
    reason: 'no_card',
  };

  const directory = makeTemporaryDirectory();
  writeMockFileTree(
    directory,
    await mockElectionPackageFileTree({ electionDefinition })
  );

  const logger = mockBaseLogger({ fn: vi.fn });

  const electionPackageResult = await readSignedElectionPackageFromDirectory(
    authStatus,
    directory,
    logger
  );
  expect(electionPackageResult).toEqual(
    err({ type: 'auth_required_before_election_package_load' })
  );
});

test('errors if election key on provided auth is different than election package election key', async () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();
  const otherElectionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  const directory = makeTemporaryDirectory();
  writeMockFileTree(
    directory,
    await mockElectionPackageFileTree({
      electionDefinition: otherElectionDefinition,
    })
  );

  const electionPackageResult = await readSignedElectionPackageFromDirectory(
    authStatus,
    directory,
    mockBaseLogger({ fn: vi.fn })
  );
  expect(electionPackageResult).toEqual(err({ type: 'election_key_mismatch' }));
});

test('errors if there is no election package in the directory', async () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();
  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  const directory = makeTemporaryDirectory();
  writeMockFileTree(directory, {});

  const electionPackageResult = await readSignedElectionPackageFromDirectory(
    authStatus,
    directory,
    mockBaseLogger({ fn: vi.fn })
  );
  expect(electionPackageResult).toEqual(err({ type: 'no_election_package' }));
});

test('errors if a user is authenticated but is not an election manager', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election } = electionDefinition;
  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_in',
    user: mockPollWorkerUser({ electionKey: constructElectionKey(election) }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  const directory = makeTemporaryDirectory();
  writeMockFileTree(
    directory,
    await mockElectionPackageFileTree({ electionDefinition })
  );

  await expect(
    readSignedElectionPackageFromDirectory(
      authStatus,
      directory,
      mockBaseLogger({ fn: vi.fn })
    )
  ).rejects.toThrow(
    'Only election managers may configure a machine from a configuration package.'
  );
});

test('configures using the most recently created election package for an election', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  const directory = makeTemporaryDirectory();
  const electionDirectory = generateElectionBasedSubfolderName(
    election,
    ballotHash
  );
  const specificSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    auth: {
      ...DEFAULT_SYSTEM_SETTINGS.auth,
      inactiveSessionTimeLimitMinutes: 20,
      overallSessionTimeLimitHours: 11,
      numIncorrectPinAttemptsAllowedBeforeCardLockout: 7,
    },
  };
  writeMockFileTree(directory, {
    [electionDirectory]: {
      [CONFIGURATION_PACKAGE_FOLDER]: {
        'older-election-package.zip': await createElectionPackageZipArchive(
          electionFamousNames2021Fixtures.electionJson.toElectionPackage()
        ),
        'newer-election-package.zip': await createElectionPackageZipArchive({
          electionDefinition,
          systemSettings: specificSystemSettings,
        }),
      },
    },
  });
  assertFilesCreatedInOrder(
    directory,
    ['older-election-package.zip', 'newer-election-package.zip'].map(
      (filename) =>
        join(electionDirectory, CONFIGURATION_PACKAGE_FOLDER, filename)
    )
  );

  const { electionPackage } = (
    await readSignedElectionPackageFromDirectory(
      authStatus,
      directory,
      mockBaseLogger({ fn: vi.fn })
    )
  ).unsafeUnwrap();
  // use correct system settings as a proxy for the correct election package
  expect(electionPackage.systemSettings).toEqual(specificSystemSettings);
});

test('configures using the most recently created election package across elections', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election, ballotHash } = electionDefinition;

  const otherElectionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  const { election: otherElection, ballotHash: otherBallotHash } =
    otherElectionDefinition;

  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  const directory = makeTemporaryDirectory();
  const electionDirectory = generateElectionBasedSubfolderName(
    election,
    ballotHash
  );
  const otherElectionDirectory = generateElectionBasedSubfolderName(
    otherElection,
    otherBallotHash
  );
  writeMockFileTree(directory, {
    [otherElectionDirectory]: {
      [CONFIGURATION_PACKAGE_FOLDER]: {
        'older-election-package.zip': await createElectionPackageZipArchive({
          electionDefinition: otherElectionDefinition,
        }),
      },
    },
    [electionDirectory]: {
      [CONFIGURATION_PACKAGE_FOLDER]: {
        'newer-election-package.zip': await createElectionPackageZipArchive({
          electionDefinition,
        }),
      },
    },
  });
  assertFilesCreatedInOrder(directory, [
    join(
      otherElectionDirectory,
      CONFIGURATION_PACKAGE_FOLDER,
      'older-election-package.zip'
    ),
    join(
      electionDirectory,
      CONFIGURATION_PACKAGE_FOLDER,
      'newer-election-package.zip'
    ),
  ]);

  const { electionPackage } = (
    await readSignedElectionPackageFromDirectory(
      authStatus,
      directory,
      mockBaseLogger({ fn: vi.fn })
    )
  ).unsafeUnwrap();
  expect(electionPackage.electionDefinition).toEqual(
    asStoredElectionDefinition(electionDefinition)
  );
});

test('configures from a package in the legacy election-packages directory', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  const directory = makeTemporaryDirectory();
  const electionDirectory = generateElectionBasedSubfolderName(
    election,
    ballotHash
  );
  writeMockFileTree(directory, {
    [electionDirectory]: {
      [LEGACY_CONFIGURATION_PACKAGE_FOLDER]: {
        'test-election-package.zip': await createElectionPackageZipArchive({
          electionDefinition,
        }),
      },
    },
  });

  const { electionPackage } = (
    await readSignedElectionPackageFromDirectory(
      authStatus,
      directory,
      mockBaseLogger({ fn: vi.fn })
    )
  ).unsafeUnwrap();
  expect(electionPackage.electionDefinition).toEqual(
    asStoredElectionDefinition(electionDefinition)
  );
});

test('configures using the most recently created package across the current and legacy directories', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  const directory = makeTemporaryDirectory();
  const electionDirectory = generateElectionBasedSubfolderName(
    election,
    ballotHash
  );
  const specificSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    auth: {
      ...DEFAULT_SYSTEM_SETTINGS.auth,
      inactiveSessionTimeLimitMinutes: 20,
    },
  };
  // The legacy package is written second so that it is the most recent. A
  // machine must prefer it over the package in the current directory, which
  // only holds if the legacy directory is actually searched.
  writeMockFileTree(directory, {
    [electionDirectory]: {
      [CONFIGURATION_PACKAGE_FOLDER]: {
        'older-configuration-package.zip':
          await createElectionPackageZipArchive({
            electionDefinition,
          }),
      },
    },
  });
  writeMockFileTree(join(directory, electionDirectory), {
    [LEGACY_CONFIGURATION_PACKAGE_FOLDER]: {
      'newer-election-package.zip': await createElectionPackageZipArchive({
        electionDefinition,
        systemSettings: specificSystemSettings,
      }),
    },
  });
  assertFilesCreatedInOrder(directory, [
    join(
      electionDirectory,
      CONFIGURATION_PACKAGE_FOLDER,
      'older-configuration-package.zip'
    ),
    join(
      electionDirectory,
      LEGACY_CONFIGURATION_PACKAGE_FOLDER,
      'newer-election-package.zip'
    ),
  ]);

  const { electionPackage } = (
    await readSignedElectionPackageFromDirectory(
      authStatus,
      directory,
      mockBaseLogger({ fn: vi.fn })
    )
  ).unsafeUnwrap();
  // use correct system settings as a proxy for the correct configuration package
  expect(electionPackage.systemSettings).toEqual(specificSystemSettings);
});

test('ignores hidden `.`-prefixed files, even if they are newer', async () => {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { election, ballotHash } = electionDefinition;
  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  const directory = makeTemporaryDirectory();
  const electionDirectory = generateElectionBasedSubfolderName(
    election,
    ballotHash
  );
  writeMockFileTree(directory, {
    [electionDirectory]: {
      [CONFIGURATION_PACKAGE_FOLDER]: {
        'older-election-package.zip': await createElectionPackageZipArchive({
          electionDefinition,
          systemSettings: safeParseSystemSettings(
            systemSettings.asText()
          ).unsafeUnwrap(),
        }),
        '._newer-hidden-file-election-package.zip':
          Buffer.from('not a zip file'),
      },
    },
  });
  assertFilesCreatedInOrder(
    directory,
    [
      'older-election-package.zip',
      '._newer-hidden-file-election-package.zip',
    ].map((filename) =>
      join(electionDirectory, CONFIGURATION_PACKAGE_FOLDER, filename)
    )
  );

  const { electionPackage } = (
    await readSignedElectionPackageFromDirectory(
      authStatus,
      directory,
      mockBaseLogger({ fn: vi.fn })
    )
  ).unsafeUnwrap();
  expect(electionPackage.electionDefinition).toEqual(
    asStoredElectionDefinition(electionDefinition)
  );
  expect(electionPackage.systemSettings).toEqual(
    safeParseSystemSettings(systemSettings.asText()).unsafeUnwrap()
  );
});

test('readSignedElectionPackageFromDirectory returns error result if election package authentication errs', async () => {
  vi.mocked(authenticateArtifactUsingSignatureFile).mockResolvedValue(
    err(new Error('Whoa!'))
  );

  const electionKey = constructElectionKey(
    electionFamousNames2021Fixtures.readElection()
  );
  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_in',
    user: mockElectionManagerUser({ electionKey }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  const directory = makeTemporaryDirectory();
  writeMockFileTree(
    directory,
    await mockElectionPackageFileTree(
      electionFamousNames2021Fixtures.electionJson.toElectionPackage()
    )
  );

  const electionPackageResult = await readSignedElectionPackageFromDirectory(
    authStatus,
    directory,
    mockBaseLogger({ fn: vi.fn })
  );
  expect(electionPackageResult).toEqual(
    err({ type: 'election_package_authentication_error' })
  );
});

test('readSignedElectionPackageFromDirectory ignores election package authentication errors if SKIP_ELECTION_PACKAGE_AUTHENTICATION is enabled', async () => {
  vi.mocked(authenticateArtifactUsingSignatureFile).mockResolvedValue(
    err(new Error('Whoa!'))
  );
  mockFeatureFlagger.enableFeatureFlag(
    BooleanEnvironmentVariableName.SKIP_ELECTION_PACKAGE_AUTHENTICATION
  );

  const electionKey = constructElectionKey(
    electionFamousNames2021Fixtures.readElection()
  );
  const authStatus: InsertedSmartCardAuth.AuthStatus = {
    status: 'logged_in',
    user: mockElectionManagerUser({ electionKey }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  const directory = makeTemporaryDirectory();
  writeMockFileTree(
    directory,
    await mockElectionPackageFileTree(
      electionFamousNames2021Fixtures.electionJson.toElectionPackage()
    )
  );

  const electionPackageResult = await readSignedElectionPackageFromDirectory(
    authStatus,
    directory,
    mockBaseLogger({ fn: vi.fn })
  );
  expect(electionPackageResult).toEqual(ok(expect.anything()));
});

test.each<{
  description: string;
  systemSettings: SystemSettings;
  isErrorExpected: boolean;
}>([
  {
    description: 'default system settings, validation enabled',
    systemSettings: DEFAULT_SYSTEM_SETTINGS,
    isErrorExpected: true,
  },
  {
    description: 'adjusted system settings, validation disabled',
    systemSettings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      disableSystemLimitChecks: true,
    },
    isErrorExpected: false,
  },
])(
  'readElectionPackageFromBuffer/File system limit validation - $description',
  async (testConfig) => {
    const electionDefinition =
      electionTwoPartyPrimaryFixtures.readElectionDefinition();
    const electionPackageContents = await electionPackageZip({
      [ElectionPackageFileName.ELECTION]: electionDefinition.electionData,
      [ElectionPackageFileName.SYSTEM_SETTINGS]: JSON.stringify(
        typedAs<SystemSettings>(testConfig.systemSettings)
      ),
    });
    const electionPackageFile = makeTemporaryFile({
      content: electionPackageContents,
    });

    const systemLimitsOverride: SystemLimits = {
      ...SYSTEM_LIMITS,
      election: {
        ...SYSTEM_LIMITS.election,
        contests: 0,
      },
    };
    const systemLimitViolation: SystemLimitViolation = {
      limitScope: 'election',
      limitType: 'contests',
      valueExceedingLimit: expect.any(Number),
    };

    const readFromBufferResult = await readElectionPackageFromBuffer(
      electionPackageContents,
      { systemLimitsOverride }
    );
    if (testConfig.isErrorExpected) {
      expect(readFromBufferResult).toEqual(
        err({ type: 'system-limit-violation', violation: systemLimitViolation })
      );
    } else {
      expect(readFromBufferResult).toEqual(ok(expect.anything()));
    }

    const readFromFileResult = await readElectionPackageFromFile(
      electionPackageFile,
      { systemLimitsOverride }
    );
    if (testConfig.isErrorExpected) {
      expect(readFromFileResult).toEqual(
        err({ type: 'system-limit-violation', violation: systemLimitViolation })
      );
    } else {
      expect(readFromFileResult).toEqual(ok(expect.anything()));
    }
  }
);

test.each<{
  description: string;
  systemSettings: SystemSettings;
  isErrorExpected: boolean;
}>([
  {
    description: 'default system settings, validation enabled',
    systemSettings: DEFAULT_SYSTEM_SETTINGS,
    isErrorExpected: true,
  },
  {
    description: 'adjusted system settings, validation disabled',
    systemSettings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      disableSystemLimitChecks: true,
    },
    isErrorExpected: false,
  },
])(
  'readSignedElectionPackageFromDirectory system limit validation - $description',
  async (testConfig) => {
    const electionDefinition =
      electionTwoPartyPrimaryFixtures.readElectionDefinition();
    const { election } = electionDefinition;
    const electionKey = constructElectionKey(election);
    const authStatus: InsertedSmartCardAuth.AuthStatus = {
      status: 'logged_in',
      user: mockElectionManagerUser({ electionKey }),
      sessionExpiresAt: mockSessionExpiresAt(),
    };

    const directory = makeTemporaryDirectory();
    writeMockFileTree(
      directory,
      await mockElectionPackageFileTree({
        electionDefinition,
        systemSettings: testConfig.systemSettings,
      })
    );

    const systemLimitsOverride: SystemLimits = {
      ...SYSTEM_LIMITS,
      markScanBallotStyle: {
        ...SYSTEM_LIMITS.markScanBallotStyle,
        candidatesSummedAcrossContests: 0,
      },
    };
    const systemLimitViolation: SystemLimitViolation = {
      limitScope: 'markScanBallotStyle',
      limitType: 'candidatesSummedAcrossContests',
      valueExceedingLimit: expect.any(Number),
      ballotStyleId: expect.any(String),
    };

    const result = await readSignedElectionPackageFromDirectory(
      authStatus,
      directory,
      mockBaseLogger({ fn: vi.fn }),
      {
        checkMarkScanSystemLimits: true,
        systemLimitsOverride,
      }
    );
    if (testConfig.isErrorExpected) {
      expect(result).toEqual(
        err({ type: 'system_limit_violation', violation: systemLimitViolation })
      );
    } else {
      expect(result).toEqual(ok(expect.anything()));
    }
  }
);

function sha256Hex(data: Buffer | string) {
  return createHash('sha256').update(data).digest('hex');
}
