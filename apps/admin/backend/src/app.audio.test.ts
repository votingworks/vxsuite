import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { assertDefined, err, ok } from '@votingworks/basics';
import { makeTemporaryFile } from '@votingworks/fixtures';
import type * as grout from '@votingworks/grout';
import { LogEventId } from '@votingworks/logging';
import { type ElectionId, LanguageCode } from '@votingworks/types';
import {
  BooleanEnvironmentVariableName,
  createZip,
  getEntries,
  getFeatureFlagMock,
  openZip,
} from '@votingworks/utils';
import type { ElectionDefinitionApi } from './election_definition/api.ts';
import {
  attachUsbDrive,
  buildTestEnvironment,
  mockSystemAdministratorAuth,
} from '../test/app.ts';

const featureFlagMock = getFeatureFlagMock();
vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

const { ENGLISH } = LanguageCode;

const MANIFEST =
  'ID,Text,File\nelectionTitle,General Election,electionTitle.mp3\n';
const MP3 = Buffer.from('ID3 title clip');

beforeEach(() => {
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.ENABLE_ADMIN_ELECTION_DESIGN
  );
  vi.stubEnv('VX_MACHINE_JURISDICTION', 'vx.test');
});

afterEach(() => {
  featureFlagMock.resetFeatureFlags();
  vi.unstubAllEnvs();
});

async function setupElection(
  electionDefinitionApiClient: grout.Client<ElectionDefinitionApi>
): Promise<ElectionId> {
  const electionId =
    await electionDefinitionApiClient.createInProgressElection();
  const electionInfo = await electionDefinitionApiClient.getElectionInfo({
    electionId,
  });
  (
    await electionDefinitionApiClient.updateElectionInfo({
      ...electionInfo,
      title: 'General Election',
      state: 'State of Hamilton',
      jurisdictionName: 'Franklin County',
      languageCodes: [ENGLISH],
    })
  ).unsafeUnwrap();
  return electionId;
}

async function writeZip(): Promise<string> {
  return makeTemporaryFile({
    content: await createZip({
      'manifest.csv': MANIFEST,
      'electionTitle.mp3': MP3,
    }),
  });
}

async function readZipEntryNames(filePath: string): Promise<string[]> {
  return getEntries(await openZip(readFileSync(filePath))).map(
    (entry) => entry.name
  );
}

test('saves and loads audio files', async () => {
  const { apiClient, electionDefinitionApiClient, auth, logger, usbPlatform } =
    buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await setupElection(electionDefinitionApiClient);
  await attachUsbDrive(apiClient, usbPlatform);

  const [savedPath] = (
    await electionDefinitionApiClient.saveAudioFiles({
      electionId,
      languageCode: ENGLISH,
      filename: 'audio/en:US?.zip',
    })
  ).unsafeUnwrap();
  expect(basename(assertDefined(savedPath))).toEqual('audio_en_US_.zip');
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.AudioFilesSaved,
    {
      message: `Saved en audio files for election definition ${electionId}.`,
      disposition: 'success',
      path: 'audio_en_US_.zip',
    }
  );
  expect(await readZipEntryNames(assertDefined(savedPath))).toEqual([
    'manifest.csv',
  ]);

  expect(
    await electionDefinitionApiClient.loadAudioFiles({
      electionId,
      languageCode: ENGLISH,
      filePath: await writeZip(),
    })
  ).toEqual(ok({ numLoaded: 1, numRemoved: 0 }));
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.AudioFilesLoaded,
    {
      message: `Loaded en audio files for election definition ${electionId}.`,
      disposition: 'success',
    }
  );

  const audioStrings = await electionDefinitionApiClient.getAudioStrings({
    electionId,
    languageCode: ENGLISH,
  });
  expect(audioStrings.find((string) => string.key === 'electionTitle')).toEqual(
    {
      key: 'electionTitle',
      context: 'Election Title',
      englishText: 'General Election',
      text: 'General Election',
      hasAudioClip: true,
    }
  );
  expect(
    audioStrings.find((string) => string.key === 'stateName')?.hasAudioClip
  ).toEqual(false);
  expect(
    await electionDefinitionApiClient.getAudioClip({
      electionId,
      languageCode: ENGLISH,
      key: 'electionTitle',
    })
  ).toEqual(MP3);
  expect(
    await electionDefinitionApiClient.getAudioClip({
      electionId,
      languageCode: ENGLISH,
      key: 'stateName',
    })
  ).toBeUndefined();
  expect(
    await electionDefinitionApiClient.getAudioClip({
      electionId,
      languageCode: LanguageCode.SPANISH,
      key: 'electionTitle',
    })
  ).toBeUndefined();

  const [resavedPath] = (
    await electionDefinitionApiClient.saveAudioFiles({
      electionId,
      languageCode: ENGLISH,
      filename: 'audio.zip',
    })
  ).unsafeUnwrap();
  expect(await readZipEntryNames(assertDefined(resavedPath))).toEqual([
    'manifest.csv',
    'electionTitle.mp3',
  ]);
});

test('returns and logs audio save and load errors', async () => {
  const { electionDefinitionApiClient, auth, logger } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await setupElection(electionDefinitionApiClient);

  const saveResult = await electionDefinitionApiClient.saveAudioFiles({
    electionId,
    languageCode: ENGLISH,
    filename: 'audio.zip',
  });
  expect(saveResult.err()?.type).toEqual('missing-usb-drive');
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.AudioFilesSaved,
    {
      message: `Error saving en audio files for election definition ${electionId}: missing-usb-drive`,
      disposition: 'failure',
      path: 'audio.zip',
    }
  );

  const loadResult = await electionDefinitionApiClient.loadAudioFiles({
    electionId,
    languageCode: ENGLISH,
    filePath: '/nonexistent/audio.zip',
  });
  expect(loadResult.err()?.type).toEqual('OpenFileError');
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.AudioFilesLoaded,
    {
      message: `Error loading en audio files for election definition ${electionId}: OpenFileError`,
      disposition: 'failure',
    }
  );
});

test('loads audio files only from removable media in production', async () => {
  const { electionDefinitionApiClient, auth, logger } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await setupElection(electionDefinitionApiClient);
  const filePath = await writeZip();

  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('VX_MACHINE_STATE', 'DEMO');
  expect(
    await electionDefinitionApiClient.loadAudioFiles({
      electionId,
      languageCode: ENGLISH,
      filePath,
    })
  ).toEqual(err({ type: 'file-not-on-usb-drive' }));
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.AudioFilesLoaded,
    {
      message: `Error loading en audio files for election definition ${electionId}: file-not-on-usb-drive`,
      disposition: 'failure',
    }
  );
  vi.stubEnv('NODE_ENV', 'test');

  expect(
    await electionDefinitionApiClient.loadAudioFiles({
      electionId,
      languageCode: ENGLISH,
      filePath,
    })
  ).toEqual(ok({ numLoaded: 1, numRemoved: 0 }));
});
