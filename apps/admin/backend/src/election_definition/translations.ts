import {
  type Election,
  type ElectionId,
  ElectionStringKey,
  hasSplits,
  LanguageCode,
  mergeUiStrings,
  type NonEnglishLanguageCode,
  type UiStringsPackage,
} from '@votingworks/types';
import type { UsbDrive } from '@votingworks/usb-drive';
import type { FileNotOnUsbDriveError } from '@votingworks/utils';
import {
  assert,
  assertDefined,
  err,
  ok,
  throwIllegalValue,
  type Result,
} from '@votingworks/basics';
import { readFile, type ReadFileError } from '@votingworks/fs';
import { CsvError, parse as parseCsv } from 'csv-parse/sync';
import { stringify as stringifyCsv } from 'csv-stringify/sync';
import {
  extractElectionStrings,
  type ElectionPackageStrings,
  type ExportDataResult,
  getElectionStringConfig,
  setUiString,
  shouldTranslateElectionString,
} from '@votingworks/backend';
import type { MissingTranslationError } from '@votingworks/election-definition-backend';
import { hmpbStringsCatalog } from '@votingworks/hmpb';
import { appStringsCatalog, sanitizeRichText } from '@votingworks/ui';
import { buildExporter } from '../util/exporter.ts';
import type { ElectionDefinitionStore } from './store.ts';

/**
 * The translation for a string during election definition. The key is a
 * serialized string key (either "<key>" or "<key>:<subkey>").
 */
export interface TranslatedString {
  key: string;
  context: string;
  englishText: string;
  translatedText?: string;
}

/**
 * Translated strings grouped into election strings, HMPB strings, and app
 * strings.
 */
interface TranslatedStrings {
  readonly electionStrings: TranslatedString[];
  readonly hmpbStrings: TranslatedString[];
  readonly appStrings: TranslatedString[];
}

const REQUIRED_COLUMNS = ['id', 'english', 'translation'] as const;

type TranslationsCsvRow = Record<(typeof REQUIRED_COLUMNS)[number], string>;

/**
 * Possible errors when importing a translations CSV file.
 */
export type TranslationsImportError =
  | FileNotOnUsbDriveError
  | ReadFileError
  | { type: 'ParseError'; error: CsvError }
  | { type: 'Empty' }
  | { type: 'MissingColumns'; columns: string[] }
  | { type: 'DuplicateKey'; key: string };

/**
 * Possible warnings when importing a translations CSV file. These rows will be
 * skipped, but won't block import.
 */
export type TranslationsImportWarning =
  | { type: 'EnglishTextMismatch'; key: string }
  | { type: 'InvalidKey'; key: string }
  | { type: 'TranslationCleared'; key: string };

/**
 * The result of importing a translations CSV file. Contains the number of
 * successfully loaded translations and any warnings, or an error if the import
 * failed.
 */
export type TranslationsImportResult = Result<
  {
    numLoaded: number;
    warnings: TranslationsImportWarning[];
  },
  TranslationsImportError
>;

const TRANSLATIONS_CSV_MAX_SIZE = 10_000_000; // 10 MB

/**
 * Serializes a string key. Keys with subkeys are converted to the format
 * <key>:<subkey>. Otherwise, the key is returned as-is.
 */
export function serializeStringKey(key: string | [string, string]): string {
  if (Array.isArray(key)) {
    return `${key[0]}:${key[1]}`;
  }
  return key;
}

/**
 * Deserializes a string key serialized with {@link serializeStringKey}.
 */
export function deserializeStringKey(key: string): string | [string, string] {
  const [stringKey, subkey, ...rest] = key.split(':');
  assert(stringKey !== undefined && rest.length === 0);
  return subkey === undefined ? stringKey : [stringKey, subkey];
}

const HMPB_STRING_CONTEXT = 'Ballot';
/**
 * Basic context descriptor for app strings (we could probably improve this to
 * be more specific for each string in the future).
 */
export const APP_STRING_CONTEXT = 'VxSuite Interface';

const ELECTION_STRING_CONTEXTS: Record<ElectionStringKey, string> = {
  [ElectionStringKey.BALLOT_LANGUAGE]: 'Ballot Language',
  [ElectionStringKey.CANDIDATE_DESIGNATION]: 'Candidate Designation',
  [ElectionStringKey.CANDIDATE_NAME]: 'Candidate Name',
  [ElectionStringKey.CONTEST_DESCRIPTION]: 'Contest Description',
  [ElectionStringKey.CONTEST_OPTION_LABEL]: 'Contest Option',
  [ElectionStringKey.CONTEST_TERM]: 'Contest Term',
  [ElectionStringKey.CONTEST_TITLE]: 'Contest Title',
  [ElectionStringKey.DISTRICT_NAME]: 'District Name',
  [ElectionStringKey.ELECTION_DATE]: 'Election Date',
  [ElectionStringKey.ELECTION_TITLE]: 'Election Title',
  [ElectionStringKey.JURISDICTION_NAME]: 'Jurisdiction Name',
  [ElectionStringKey.PARTY_FULL_NAME]: 'Party Full Name',
  [ElectionStringKey.PARTY_NAME]: 'Party Short Name',
  [ElectionStringKey.POLLING_PLACE_NAME]: 'Polling Place Name',
  [ElectionStringKey.PRECINCT_NAME]: 'Precinct Name',
  [ElectionStringKey.PRECINCT_SPLIT_NAME]: 'Precinct Split Name',
  [ElectionStringKey.STATE_NAME]: 'State Name',
};

// @coverage-defer
function findParentName(
  election: Election,
  key: ElectionStringKey,
  subkey?: string
): string | undefined {
  switch (key) {
    case ElectionStringKey.CONTEST_DESCRIPTION:
    case ElectionStringKey.CONTEST_TERM:
      return assertDefined(
        election.contests.find((contest) => contest.id === subkey)
      ).title;
    case ElectionStringKey.CANDIDATE_DESIGNATION:
    case ElectionStringKey.CANDIDATE_NAME:
      return assertDefined(
        election.contests.find(
          (contest) =>
            contest.type === 'candidate' &&
            contest.candidates.some((candidate) => candidate.id === subkey)
        )
      ).title;
    case ElectionStringKey.CONTEST_OPTION_LABEL:
      return assertDefined(
        election.contests.find(
          (contest) =>
            contest.type === 'yesno' &&
            contest.options.some((option) => option.id === subkey)
        )
      ).title;
    case ElectionStringKey.PRECINCT_SPLIT_NAME:
      return assertDefined(
        election.precincts.find(
          (precinct) =>
            hasSplits(precinct) &&
            precinct.splits.some((split) => split.id === subkey)
        )
      ).name;
    case ElectionStringKey.BALLOT_LANGUAGE:
    case ElectionStringKey.CONTEST_TITLE:
    case ElectionStringKey.DISTRICT_NAME:
    case ElectionStringKey.ELECTION_DATE:
    case ElectionStringKey.ELECTION_TITLE:
    case ElectionStringKey.JURISDICTION_NAME:
    case ElectionStringKey.PARTY_FULL_NAME:
    case ElectionStringKey.PARTY_NAME:
    case ElectionStringKey.POLLING_PLACE_NAME:
    case ElectionStringKey.PRECINCT_NAME:
    case ElectionStringKey.STATE_NAME:
      return undefined;
    default:
      return throwIllegalValue(key);
  }
}

/**
 * Creates a context string to describe where the given election string is used.
 * This is intended to help users who are creating translations/audio in
 * understanding how the given text is used.
 */
export function electionStringContext(
  election: Election,
  stringKey: ElectionStringKey | [ElectionStringKey, string]
): string {
  const [key, subkey] =
    typeof stringKey === 'string' ? [stringKey, undefined] : stringKey;
  const label = ELECTION_STRING_CONTEXTS[key];
  const parentName = findParentName(election, key, subkey);
  return parentName ? `${label}: ${parentName}` : label;
}

function isRichText(key: string): boolean {
  return key.startsWith(`${ElectionStringKey.CONTEST_DESCRIPTION}:`);
}

/**
 * Loads all strings for the given election and language code along with any
 * saved translations. Outdated translations are omitted (if the English source
 * text has changed).
 */
export function loadStringsAndTranslations(
  store: ElectionDefinitionStore,
  election: Election,
  languageCode: NonEnglishLanguageCode
): TranslatedStrings {
  assert(
    assertDefined(store.getElectionInfo()).languageCodes.includes(languageCode),
    'Language not configured for election definition'
  );
  const { shouldTransliterateCandidateNames } = store.getSystemSettings(
    election.id
  );
  const savedTranslations = new Map(
    store
      .getTranslations(election.id, languageCode)
      .map((translation) => [translation.key, translation])
  );

  function loadSavedTranslation(
    key: string,
    englishText: string
  ): string | undefined {
    const savedTranslation = savedTranslations.get(key);
    // If the English source text has changed since the translation was saved,
    // omit the outdated translation.
    return savedTranslation?.englishText === englishText
      ? savedTranslation.translatedText
      : undefined;
  }

  const groups: TranslatedStrings = {
    electionStrings: extractElectionStrings(election)
      .filter((electionString) =>
        shouldTranslateElectionString(electionString, languageCode, {
          shouldTransliterateCandidateNames,
        })
      )
      .map(({ stringKey, stringInEnglish }) => {
        const key = serializeStringKey(stringKey);
        return {
          key,
          context: electionStringContext(election, stringKey),
          englishText: stringInEnglish,
          translatedText: loadSavedTranslation(key, stringInEnglish),
        };
      }),

    hmpbStrings: Object.entries(hmpbStringsCatalog).map(
      ([key, englishText]) => ({
        key,
        context: HMPB_STRING_CONTEXT,
        englishText,
        translatedText: loadSavedTranslation(key, englishText),
      })
    ),

    appStrings: Object.entries(appStringsCatalog).map(([key, englishText]) => ({
      key,
      context: APP_STRING_CONTEXT,
      englishText,
      translatedText: loadSavedTranslation(key, englishText),
    })),
  };
  const allKeys = Object.values(groups)
    .flat()
    .map((string) => string.key);
  assert(new Set(allKeys).size === allKeys.length, 'Duplicate string keys');
  return groups;
}

/**
 * Loads the translations CSV from the given file path. Parses translations and
 * loads them into the store.
 */
export async function importTranslations(
  store: ElectionDefinitionStore,
  electionId: ElectionId,
  filePath: string,
  languageCode: NonEnglishLanguageCode
): Promise<TranslationsImportResult> {
  const file = await readFile(filePath, { maxSize: TRANSLATIONS_CSV_MAX_SIZE });
  if (file.isErr()) return file;

  let rows: Array<Record<string, string>>;
  try {
    rows = parseCsv(file.ok(), {
      bom: true,
      columns: (header: string[]) =>
        header.map((column) => column.toLowerCase()),
      skipEmptyLines: true,
      skipRecordsWithEmptyValues: true,
    });
  } catch (error) {
    assert(error instanceof CsvError);
    return err({ type: 'ParseError', error });
  }

  const [firstRow] = rows;
  if (!firstRow) return err({ type: 'Empty' });
  const missingColumns = REQUIRED_COLUMNS.filter(
    (column) => !(column in firstRow)
  );
  if (missingColumns.length > 0) {
    return err({ type: 'MissingColumns', columns: missingColumns });
  }

  const { election } = assertDefined(store.getElection(electionId));
  const translationsByKey = new Map(
    Object.values(loadStringsAndTranslations(store, election, languageCode))
      .flat()
      .map((translation) => [translation.key, translation])
  );

  const warnings: TranslationsImportWarning[] = [];
  let numLoaded = 0;
  const seenKeys = new Set<string>();
  for (const row of rows as TranslationsCsvRow[]) {
    if (seenKeys.has(row.id)) {
      return err({ type: 'DuplicateKey', key: row.id });
    }
    seenKeys.add(row.id);

    const savedTranslation = translationsByKey.get(row.id);
    if (!savedTranslation) {
      warnings.push({ type: 'InvalidKey', key: row.id });
    } else if (savedTranslation.englishText !== row.english) {
      warnings.push({ type: 'EnglishTextMismatch', key: row.id });
    } else {
      const translatedText =
        (isRichText(row.id)
          ? sanitizeRichText(row.translation)
          : row.translation
        ).trim() || undefined;
      translationsByKey.set(row.id, { ...savedTranslation, translatedText });
      if (translatedText) {
        numLoaded += 1;
      } else if (savedTranslation.translatedText) {
        warnings.push({ type: 'TranslationCleared', key: row.id });
      }
    }
  }

  store.updateTranslations(electionId, languageCode, [
    ...translationsByKey.values(),
  ]);
  return ok({ numLoaded, warnings });
}

/**
 * Exports translations from the store in CSV format to the given USB drive.
 */
export async function exportTranslations(
  store: ElectionDefinitionStore,
  electionId: ElectionId,
  usbDrive: UsbDrive,
  languageCode: NonEnglishLanguageCode,
  filename: string
): Promise<ExportDataResult> {
  const { election } = assertDefined(store.getElection(electionId));
  const translationRows = Object.values(
    loadStringsAndTranslations(store, election, languageCode)
  )
    .flat()
    .map((translation) => ({
      ID: translation.key,
      Context: translation.context,
      English: translation.englishText,
      Translation: translation.translatedText,
    }));
  const csvContents = stringifyCsv(translationRows, {
    header: true,
    bom: true,
  });
  const exporter = buildExporter(usbDrive);
  return exporter.exportDataToUsbDrive('', filename, csvContents);
}

function buildElectionStrings(
  election: Election,
  translatedStringsByLanguage: Map<NonEnglishLanguageCode, TranslatedStrings>
): Result<UiStringsPackage, MissingTranslationError> {
  const allElectionStrings = extractElectionStrings(election);
  const electionStrings: UiStringsPackage = {};

  for (const electionString of allElectionStrings) {
    const { stringKey, stringInEnglish } = electionString;
    const config = getElectionStringConfig(electionString);
    if (config.customTranslationMethod) {
      for (const languageCode of [
        LanguageCode.ENGLISH,
        ...translatedStringsByLanguage.keys(),
      ]) {
        setUiString(
          electionStrings,
          languageCode,
          stringKey,
          config.customTranslationMethod({
            stringKey,
            stringInEnglish,
            election,
            languageCode,
          })
        );
      }
    } else {
      setUiString(
        electionStrings,
        LanguageCode.ENGLISH,
        stringKey,
        stringInEnglish
      );
    }
  }

  for (const [languageCode, translatedStrings] of translatedStringsByLanguage) {
    const translatedStringsByKey = new Map(
      translatedStrings.electionStrings.map((string) => [string.key, string])
    );
    for (const { stringKey } of allElectionStrings) {
      const string = translatedStringsByKey.get(serializeStringKey(stringKey));
      // Skip strings that aren't supposed to be translated in this language
      if (!string) continue;
      // Error on strings that are supposed to be translated but are missing translation
      if (!string.translatedText) {
        return err({ error: 'missingTranslation', languageCode });
      }
      setUiString(
        electionStrings,
        languageCode,
        stringKey,
        string.translatedText
      );
    }
  }
  return ok(electionStrings);
}

function buildHmpbStrings(
  translatedStringsByLanguage: Map<NonEnglishLanguageCode, TranslatedStrings>
): Result<UiStringsPackage, MissingTranslationError> {
  const hmpbStrings: UiStringsPackage = {};
  for (const [key, englishText] of Object.entries(hmpbStringsCatalog)) {
    setUiString(hmpbStrings, LanguageCode.ENGLISH, key, englishText);
  }
  for (const [languageCode, translatedStrings] of translatedStringsByLanguage) {
    for (const { key, translatedText } of translatedStrings.hmpbStrings) {
      if (!translatedText) {
        return err({ error: 'missingTranslation', languageCode });
      }
      setUiString(hmpbStrings, languageCode, key, translatedText);
    }
  }
  return ok(hmpbStrings);
}

function buildAppStrings(
  translatedStringsByLanguage: Map<NonEnglishLanguageCode, TranslatedStrings>
): Result<UiStringsPackage, MissingTranslationError> {
  const appStrings: UiStringsPackage = {};
  for (const [key, englishText] of Object.entries(appStringsCatalog)) {
    setUiString(appStrings, LanguageCode.ENGLISH, key, englishText);
  }
  for (const [languageCode, translatedStrings] of translatedStringsByLanguage) {
    for (const { key, translatedText } of translatedStrings.appStrings) {
      if (!translatedText) {
        return err({ error: 'missingTranslation', languageCode });
      }
      setUiString(appStrings, languageCode, key, translatedText);
    }
  }
  return ok(appStrings);
}

/**
 * Loads the stored translations for all strings shown on a ballot (useful for
 * rendering ballot previews). Errors if any translations are missing.
 */
export function loadTranslatedStringsForBallot(
  store: ElectionDefinitionStore,
  election: Election,
  languageCode: LanguageCode
): Result<UiStringsPackage, MissingTranslationError> {
  const translatedStringsByLanguage = new Map<
    NonEnglishLanguageCode,
    TranslatedStrings
  >();
  if (languageCode !== LanguageCode.ENGLISH) {
    translatedStringsByLanguage.set(
      languageCode,
      loadStringsAndTranslations(store, election, languageCode)
    );
  }
  const electionStrings = buildElectionStrings(
    election,
    translatedStringsByLanguage
  );
  if (electionStrings.isErr()) return electionStrings;
  const hmpbStrings = buildHmpbStrings(translatedStringsByLanguage);
  if (hmpbStrings.isErr()) return hmpbStrings;
  return ok(mergeUiStrings(electionStrings.ok(), hmpbStrings.ok()));
}

/**
 * Loads the stored translations for all strings exported in an election
 * package. Errors if any translations are missing.
 */
export function loadTranslatedStringsForElectionPackage(
  store: ElectionDefinitionStore,
  election: Election
): Result<ElectionPackageStrings, MissingTranslationError> {
  const translatedStringsByLanguage = new Map(
    assertDefined(store.getElectionInfo())
      .languageCodes.filter(
        (languageCode) => languageCode !== LanguageCode.ENGLISH
      )
      .map((languageCode) => [
        languageCode,
        loadStringsAndTranslations(store, election, languageCode),
      ])
  );
  const electionStrings = buildElectionStrings(
    election,
    translatedStringsByLanguage
  );
  if (electionStrings.isErr()) return electionStrings;
  const hmpbStrings = buildHmpbStrings(translatedStringsByLanguage);
  if (hmpbStrings.isErr()) return hmpbStrings;
  const appStrings = buildAppStrings(translatedStringsByLanguage);
  if (appStrings.isErr()) return appStrings;
  return ok({
    appStrings: appStrings.ok(),
    hmpbStrings: hmpbStrings.ok(),
    electionStrings: electionStrings.ok(),
  });
}
