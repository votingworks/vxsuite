import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import {
  translateAllElectionPackageStrings,
  readElectionPackageFromFile,
  type Translator,
} from '@votingworks/backend';
import { assertDefined } from '@votingworks/basics';
import {
  electionFamousNames2021Fixtures,
  makeTemporaryDirectory,
} from '@votingworks/fixtures';
import {
  createPlaywrightRendererPool,
  hmpbStringsCatalog,
} from '@votingworks/hmpb';
import {
  BallotType,
  DEFAULT_SYSTEM_SETTINGS,
  type Election,
  ElectionPackageFileName,
  formatBallotHash,
  LATEST_SOFTWARE_VERSION,
  LanguageCode,
  type RegisteredVoterCount,
} from '@votingworks/types';
import { getEntries, openZip, readEntry } from '@votingworks/utils';
import {
  needsColorNormalization,
  normalizeBallotColorModeForPrinting,
} from './ballot_pdfs.ts';
import { LocalFileStorageClient } from './file_storage_client.ts';
import {
  type ElectionPackageAndBallotsContext,
  type ElectionPackageAndBallotsInput,
  renderElectionPackageAndBallots,
} from './render_election_package_and_ballots.ts';

vi.mock(import('./ballot_pdfs.ts'), async (importActual) => ({
  ...(await importActual()),
  needsColorNormalization: vi.fn(),
  normalizeBallotColorModeForPrinting: vi.fn(),
}));

const fullElection = electionFamousNames2021Fixtures.readElection();
const ballotStyle = assertDefined(fullElection.ballotStyles[0]);
const precinctId = assertDefined(ballotStyle.precincts[0]);
const election: Election = {
  ...fullElection,
  precincts: fullElection.precincts.filter((p) => p.id === precinctId),
  ballotStyles: [{ ...ballotStyle, precincts: [precinctId] }],
  pollingPlaces: fullElection.pollingPlaces
    .filter((place) => place.precincts[precinctId])
    .map((place) => ({
      ...place,
      precincts: { [precinctId]: assertDefined(place.precincts[precinctId]) },
    })),
};
const REGISTERED_VOTER_COUNT: RegisteredVoterCount = {
  total: 100,
  byParty: { [assertDefined(fullElection.parties[0]).id]: 60 },
  nonpartisan: 40,
};

const englishOnlyTranslator: Translator = {
  translateText: () => Promise.reject(new Error('Unexpected translation')),
};

const translatedStrings = await translateAllElectionPackageStrings(
  election,
  englishOnlyTranslator,
  hmpbStringsCatalog,
  [{ languages: [LanguageCode.ENGLISH] }]
);

let storageRoot: string;
let context: ElectionPackageAndBallotsContext;

function baseInput(): ElectionPackageAndBallotsInput {
  return {
    election,
    translatedStrings,
    ballotTemplateId: 'VxDefaultBallot',
    getCandidateOrderings: (bs) => bs.orderedCandidatesByContest,
    compact: false,
    systemSettings: DEFAULT_SYSTEM_SETTINGS,
    registeredVoterCounts: { [precinctId]: REGISTERED_VOTER_COUNT },
    softwareVersion: LATEST_SOFTWARE_VERSION,
    electionSerializationFormat: 'vxf',
  };
}

async function readZipEntryNames(path: string): Promise<string[]> {
  const zip = await openZip(await readFile(path));
  return getEntries(zip).map((entry) => entry.name);
}

beforeEach(() => {
  vi.mocked(needsColorNormalization).mockReturnValue(false);
  storageRoot = makeTemporaryDirectory();
  context = {
    createRendererPool: () => createPlaywrightRendererPool(2),
    fileStorageClient: new LocalFileStorageClient(storageRoot),
    outputDirectory: 'output',
    scratchDir: { path: makeTemporaryDirectory() },
    emitProgress: vi.fn(),
  };
});

afterEach(() => {
  vi.mocked(needsColorNormalization).mockReset();
  vi.mocked(normalizeBallotColorModeForPrinting).mockReset();
});

test('renders the election package and the official, sample and test ballot zips', async () => {
  const audioClips =
    '{"dataBase64":"Y2xpcA==","id":"clip-1","languageCode":"en"}\n';
  const output = await renderElectionPackageAndBallots(context, {
    ...baseInput(),
    audio: {
      uiStringAudioIds: { en: { electionTitle: ['clip-1'] } },
      uiStringAudioClips: Readable.from([audioClips]),
    },
    shouldExportSampleBallots: true,
    shouldExportTestBallots: true,
  });

  const ballotHash = formatBallotHash(output.electionDefinition.ballotHash);
  expect(output.electionPackagePath).toMatch(
    new RegExp(`^output/election-package-${ballotHash}-[0-9a-f]+\\.zip$`)
  );
  expect(output).toMatchObject({
    officialBallotsPath: `output/official-ballots-${ballotHash}.zip`,
    sampleBallotsPath: `output/sample-ballots-${ballotHash}.zip`,
    testBallotsPath: `output/test-ballots-${ballotHash}.zip`,
  });
  expect(context.emitProgress).toHaveBeenCalled();
  expect(normalizeBallotColorModeForPrinting).not.toHaveBeenCalled();

  const electionPackagePath = join(
    storageRoot,
    assertDefined(output.electionPackagePath)
  );
  expect(await readFile(electionPackagePath)).toEqual(
    await readFile(output.electionPackageScratchPath)
  );
  const { electionPackage } = (
    await readElectionPackageFromFile(electionPackagePath)
  ).unsafeUnwrap();
  expect(electionPackage.electionDefinition.ballotHash).toEqual(
    output.electionDefinition.ballotHash
  );
  expect(electionPackage.systemSettings).toEqual(DEFAULT_SYSTEM_SETTINGS);
  expect(electionPackage.registeredVoterCounts).toEqual({ [precinctId]: 100 });
  expect(electionPackage.registeredVoterCountsByParty).toEqual({
    [precinctId]: REGISTERED_VOTER_COUNT,
  });
  expect(electionPackage.uiStringAudioIds).toEqual({
    en: { electionTitle: ['clip-1'] },
  });

  const electionPackageEntryNames =
    await readZipEntryNames(electionPackagePath);
  expect(electionPackageEntryNames).toEqual(
    expect.arrayContaining([
      ElectionPackageFileName.METADATA,
      ElectionPackageFileName.APP_STRINGS,
      ElectionPackageFileName.ELECTION,
      ElectionPackageFileName.SYSTEM_SETTINGS,
      ElectionPackageFileName.REGISTERED_VOTER_COUNTS,
      ElectionPackageFileName.REGISTERED_VOTER_COUNTS_BY_PARTY,
      ElectionPackageFileName.AUDIO_IDS,
      ElectionPackageFileName.AUDIO_CLIPS,
      ElectionPackageFileName.BALLOTS,
    ])
  );
  expect(electionPackageEntryNames).not.toContain(
    ElectionPackageFileName.BALLOT_POSITIONS
  );

  const electionPackageEntries = getEntries(
    await openZip(await readFile(electionPackagePath))
  );
  const audioClipsEntry = assertDefined(
    electionPackageEntries.find(
      (entry) => entry.name === ElectionPackageFileName.AUDIO_CLIPS
    )
  );
  expect((await readEntry(audioClipsEntry)).toString('utf-8')).toEqual(
    audioClips
  );

  const ballotsEntry = assertDefined(
    electionPackageEntries.find(
      (entry) => entry.name === ElectionPackageFileName.BALLOTS
    )
  );
  const encodedBallots = (await readEntry(ballotsEntry))
    .toString('utf-8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(
    encodedBallots.map(({ ballotMode, ballotType }) => [ballotMode, ballotType])
  ).toEqual(
    expect.arrayContaining([
      ['official', BallotType.Precinct],
      ['official', BallotType.Absentee],
      ['sample', BallotType.Precinct],
      ['test', BallotType.Precinct],
    ])
  );
  expect(encodedBallots).toHaveLength(6);

  for (const [path, mode, hasCalibrationSheet] of [
    [assertDefined(output.officialBallotsPath), 'official', true],
    [assertDefined(output.sampleBallotsPath), 'sample', false],
    [assertDefined(output.testBallotsPath), 'test', true],
  ] as const) {
    const entryNames = await readZipEntryNames(join(storageRoot, path));
    expect(entryNames.filter((name) => name.startsWith(`${mode}-`))).toEqual(
      expect.arrayContaining([
        expect.stringMatching(new RegExp(`^${mode}-precinct-ballot-.*\\.pdf$`)),
        expect.stringMatching(new RegExp(`^${mode}-absentee-ballot-.*\\.pdf$`)),
      ])
    );
    expect(entryNames.includes('VxScan-calibration-sheet.pdf')).toEqual(
      hasCalibrationSheet
    );
  }
});

test('renders a split election definition with ballot audit IDs and normalizes ballot colors', async () => {
  vi.mocked(needsColorNormalization).mockReturnValue(true);
  const output = await renderElectionPackageAndBallots(context, {
    ...baseInput(),
    systemSettings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      splitElectionDefinition: true,
    },
    shouldStoreElectionPackage: false,
    numAuditIdBallots: 2,
  });

  expect(output.electionPackagePath).toBeUndefined();
  expect(output.sampleBallotsPath).toBeUndefined();
  expect(output.testBallotsPath).toBeUndefined();
  expect(normalizeBallotColorModeForPrinting).toHaveBeenCalledTimes(2);
  expect(await readdir(join(storageRoot, 'output'))).toEqual([
    `official-ballots-${formatBallotHash(output.electionDefinition.ballotHash)}.zip`,
  ]);

  const electionPackagePath = output.electionPackageScratchPath;
  expect(await readZipEntryNames(electionPackagePath)).toEqual(
    expect.arrayContaining([
      ElectionPackageFileName.BALLOT_POSITIONS,
      ElectionPackageFileName.CANDIDATE_ORDERINGS,
    ])
  );
  const { electionPackage } = (
    await readElectionPackageFromFile(electionPackagePath)
  ).unsafeUnwrap();
  expect(electionPackage.systemSettings).toEqual({
    ...DEFAULT_SYSTEM_SETTINGS,
    splitElectionDefinition: true,
    precinctScanEnableBallotAuditIds: true,
  });
  expect(electionPackage.uiStringAudioIds).toEqual({});

  expect(
    (
      await readZipEntryNames(join(storageRoot, output.officialBallotsPath))
    ).sort()
  ).toEqual([
    'VxScan-calibration-sheet.pdf',
    expect.stringMatching(/^official-precinct-ballot-.*-1\.pdf$/),
    expect.stringMatching(/^official-precinct-ballot-.*-2\.pdf$/),
  ]);
});
