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
  getFeatureFlagMock,
} from '@votingworks/utils';
import { parse as parseCsv } from 'csv-parse/sync';
import { stringify as stringifyCsv } from 'csv-stringify/sync';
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

const { SPANISH } = LanguageCode;

interface CsvRow {
  ID: string;
  Context: string;
  English: string;
  Translation: string;
}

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
      languageCodes: [LanguageCode.ENGLISH, SPANISH],
    })
  ).unsafeUnwrap();
  (
    await electionDefinitionApiClient.updateDistricts({
      electionId,
      newDistricts: [{ id: 'district-1', name: 'District 1' }],
    })
  ).unsafeUnwrap();
  return electionId;
}

function readCsv(filePath: string): CsvRow[] {
  return parseCsv(readFileSync(filePath, 'utf8'), {
    bom: true,
    columns: true,
  });
}

test('saves and loads a translations file', async () => {
  const { apiClient, electionDefinitionApiClient, auth, logger, usbPlatform } =
    buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await setupElection(electionDefinitionApiClient);
  await attachUsbDrive(apiClient, usbPlatform);

  const saveResult = await electionDefinitionApiClient.saveTranslationsFile({
    electionId,
    languageCode: SPANISH,
    filename: 'translations.csv',
  });
  const [savedPath] = saveResult.unsafeUnwrap();
  expect(basename(assertDefined(savedPath))).toEqual('translations.csv');
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.TranslationsFileSaved,
    {
      message: `Saved es-US translations file for election definition ${electionId}.`,
      disposition: 'success',
      path: 'translations.csv',
    }
  );
  const rows = readCsv(assertDefined(savedPath));

  const filePath = makeTemporaryFile({
    content: stringifyCsv(
      [
        ...rows.map((row) =>
          row.ID === 'electionTitle'
            ? { ...row, Translation: 'Elección General' }
            : row
        ),
        {
          ID: 'contestTitle:no-such-contest',
          Context: 'Contest Title',
          English: 'Mayor',
          Translation: 'Alcalde',
        },
      ],
      { header: true }
    ),
  });
  expect(
    await electionDefinitionApiClient.loadTranslationsFile({
      electionId,
      languageCode: SPANISH,
      filePath,
    })
  ).toEqual(
    ok({
      numLoaded: 1,
      warnings: [{ type: 'InvalidKey', key: 'contestTitle:no-such-contest' }],
    })
  );
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.TranslationsFileLoaded,
    {
      message: `Loaded es-US translations file for election definition ${electionId}.`,
      disposition: 'success',
    }
  );

  const translations = await electionDefinitionApiClient.getTranslations({
    electionId,
    languageCode: SPANISH,
  });
  expect(translations).toHaveLength(rows.length);
  expect(translations[2]).toEqual({
    key: 'electionTitle',
    context: 'Election Title',
    englishText: 'General Election',
    translatedText: 'Elección General',
  });

  const [resavedPath] = (
    await electionDefinitionApiClient.saveTranslationsFile({
      electionId,
      languageCode: SPANISH,
      filename: 'translations.csv',
    })
  ).unsafeUnwrap();
  expect(readCsv(assertDefined(resavedPath))[2]).toEqual({
    ID: 'electionTitle',
    Context: 'Election Title',
    English: 'General Election',
    Translation: 'Elección General',
  });
});

test('returns and logs save and load errors', async () => {
  const { electionDefinitionApiClient, auth, logger } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await setupElection(electionDefinitionApiClient);

  const saveResult = await electionDefinitionApiClient.saveTranslationsFile({
    electionId,
    languageCode: SPANISH,
    filename: 'translations.csv',
  });
  expect(saveResult.err()?.type).toEqual('missing-usb-drive');
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.TranslationsFileSaved,
    {
      message: `Error saving es-US translations file for election definition ${electionId}: missing-usb-drive`,
      disposition: 'failure',
      path: 'translations.csv',
    }
  );

  const loadResult = await electionDefinitionApiClient.loadTranslationsFile({
    electionId,
    languageCode: SPANISH,
    filePath: '/nonexistent/translations.csv',
  });
  expect(loadResult.err()?.type).toEqual('OpenFileError');
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.TranslationsFileLoaded,
    {
      message: `Error loading es-US translations file for election definition ${electionId}: OpenFileError`,
      disposition: 'failure',
    }
  );
});

test('translations file names are safe to save to a USB drive', async () => {
  const { apiClient, electionDefinitionApiClient, auth, logger, usbPlatform } =
    buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await setupElection(electionDefinitionApiClient);
  await attachUsbDrive(apiClient, usbPlatform);

  const [savedPath] = (
    await electionDefinitionApiClient.saveTranslationsFile({
      electionId,
      languageCode: SPANISH,
      filename: 'translations/es:US?.csv',
    })
  ).unsafeUnwrap();
  expect(basename(assertDefined(savedPath))).toEqual('translations_es_US_.csv');
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.TranslationsFileSaved,
    expect.objectContaining({ path: 'translations_es_US_.csv' })
  );
});

test('loads translations only from removable media in production', async () => {
  const { electionDefinitionApiClient, auth, logger } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await setupElection(electionDefinitionApiClient);
  const filePath = makeTemporaryFile({
    content:
      'ID,Context,English,Translation\nelectionTitle,Election Title,General Election,Elección General\n',
  });

  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('VX_MACHINE_STATE', 'DEMO');
  expect(
    await electionDefinitionApiClient.loadTranslationsFile({
      electionId,
      languageCode: SPANISH,
      filePath,
    })
  ).toEqual(err({ type: 'file-not-on-usb-drive' }));
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.TranslationsFileLoaded,
    {
      message: `Error loading es-US translations file for election definition ${electionId}: file-not-on-usb-drive`,
      disposition: 'failure',
    }
  );
  vi.stubEnv('NODE_ENV', 'test');

  expect(
    await electionDefinitionApiClient.loadTranslationsFile({
      electionId,
      languageCode: SPANISH,
      filePath,
    })
  ).toEqual(ok({ numLoaded: 1, warnings: [] }));
});
