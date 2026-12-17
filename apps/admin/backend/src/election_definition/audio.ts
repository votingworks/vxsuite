import type { Buffer } from 'node:buffer';
import { basename } from 'node:path';
import { Readable } from 'node:stream';
import {
  type Election,
  type ElectionId,
  LanguageCode,
  type UiStringAudioClip,
  type UiStringAudioIdsPackage,
} from '@votingworks/types';
import type { UsbDrive } from '@votingworks/usb-drive';
import {
  createZip,
  type FileNotOnUsbDriveError,
  getEntries,
  openZip,
  readEntry,
  readTextEntry,
} from '@votingworks/utils';
import {
  assert,
  assertDefined,
  err,
  ok,
  type Result,
} from '@votingworks/basics';
import { readFile, type ReadFileError } from '@votingworks/fs';
import { CsvError, parse as parseCsv } from 'csv-parse/sync';
import { stringify as stringifyCsv } from 'csv-stringify/sync';
import {
  type ExportDataResult,
  extractElectionStrings,
  getElectionStringConfig,
  setUiStringAudioIds,
} from '@votingworks/backend';
import { appStringsCatalog } from '@votingworks/ui';
import { buildExporter } from '../util/exporter.ts';
import type { ElectionDefinitionStore } from './store.ts';
import {
  APP_STRING_CONTEXT,
  deserializeStringKey,
  electionStringContext,
  loadStringsAndTranslations,
  serializeStringKey,
} from './translations.ts';

/**
 * The audio entry for a string during election definition. The key is a
 * serialized string key (either "<key>" or "<key>:<subkey>"). The hasAudioClip
 * flag indicates if audio has been stored for this string, but we only load the
 * audio into memory as needed.
 */
export interface AudioString {
  key: string;
  context: string;
  text?: string;
  englishText: string;
  hasAudioClip: boolean;
}

/**
 * The audio clip data for a string. The key is a serialized string key (either
 * "<key>" or "<key>:<subkey>").
 */
export interface AudioClip {
  key: string;
  text: string;
  audioData: Buffer;
}

/**
 * Blocking errors that can occur during the import of audio clips.
 */
export type AudioImportError =
  | FileNotOnUsbDriveError
  | ReadFileError
  | { type: 'InvalidZip' }
  | { type: 'MissingManifest' }
  | { type: 'ManifestParseError'; error: CsvError }
  | { type: 'ManifestEmpty' }
  | { type: 'ManifestMissingColumns'; columns: string[] }
  | { type: 'InvalidEntries'; entries: InvalidAudioEntry[] };

/**
 * Error for a single audio clip entry (either a row in the manifest or an
 * invalid file).
 */
export type InvalidAudioEntry =
  | {
      key: string;
      reason: 'DuplicateKey' | 'InvalidKey' | 'TextMismatch';
    }
  | {
      fileName: string;
      reason: 'InvalidAudioFile' | 'UnmatchedAudioFile';
    };

/**
 * Result of importing audio files. Either the number loaded or an error.
 */
export type AudioImportResult = Result<
  { numLoaded: number; numRemoved: number },
  AudioImportError
>;

const MANIFEST_FILE_NAME = 'manifest.csv';

const REQUIRED_COLUMNS = ['ID', 'Text'] as const;

const AUDIO_ZIP_MAX_SIZE = 500_000_000; // 500 MB

/**
 * Loads the all of the strings that need audio for a given election and
 * language code, as well as the corresponding text and whether audio clips
 * exist for them. Outdated audio clips are skipped (if the source text has
 * changed since they were loaded).
 */
export function loadStringsAndAudio(
  store: ElectionDefinitionStore,
  election: Election,
  languageCode: LanguageCode
): AudioString[] {
  assert(
    assertDefined(store.getElectionInfo()).languageCodes.includes(languageCode),
    'Language not configured for election definition'
  );
  const savedClipTexts = new Map(
    store
      .getAudioClipsWithText(election.id, languageCode)
      .map((clip) => [clip.key, clip.text])
  );

  const audioStrings: AudioString[] = [];
  function addAudioString(
    key: string,
    context: string,
    englishText: string,
    text?: string
  ): void {
    if (!englishText) return;
    const currentText = text || undefined;
    audioStrings.push({
      key,
      context,
      englishText,
      text: currentText,
      // If the source text has changed since the audio clip was saved, omit the
      // outdated audio clip.
      hasAudioClip:
        currentText !== undefined && savedClipTexts.get(key) === currentText,
    });
  }

  if (languageCode === LanguageCode.ENGLISH) {
    for (const { stringKey, stringInEnglish } of extractElectionStrings(
      election
    )) {
      addAudioString(
        serializeStringKey(stringKey),
        electionStringContext(election, stringKey),
        stringInEnglish,
        stringInEnglish
      );
    }
    for (const [key, englishText] of Object.entries(appStringsCatalog)) {
      addAudioString(key, APP_STRING_CONTEXT, englishText, englishText);
    }
  } else {
    const { electionStrings, appStrings } = loadStringsAndTranslations(
      store,
      election,
      languageCode
    );
    const translatableElectionStringKeys = new Set(
      electionStrings.map((string) => string.key)
    );
    const translatedElectionTexts = new Map(
      electionStrings.map((string) => [string.key, string.translatedText])
    );
    for (const electionString of extractElectionStrings(election)) {
      const { stringKey, stringInEnglish } = electionString;
      const key = serializeStringKey(stringKey);
      const config = getElectionStringConfig(electionString);
      // Skip non-translatable strings, like candidate names when
      // transliteration is turned off
      const isTranslatable =
        config.customTranslationMethod ||
        translatableElectionStringKeys.has(key);
      if (isTranslatable) {
        const translatedText = config.customTranslationMethod
          ? config.customTranslationMethod({
              stringKey,
              stringInEnglish,
              election,
              languageCode,
            })
          : translatedElectionTexts.get(key);
        addAudioString(
          key,
          electionStringContext(election, stringKey),
          stringInEnglish,
          translatedText
        );
      }
    }
    const translatedAppTexts = new Map(
      appStrings.map((string) => [string.key, string.translatedText])
    );
    for (const [key, englishText] of Object.entries(appStringsCatalog)) {
      addAudioString(
        key,
        APP_STRING_CONTEXT,
        englishText,
        translatedAppTexts.get(key)
      );
    }
  }

  const allKeys = audioStrings.map((audioString) => audioString.key);
  assert(new Set(allKeys).size === allKeys.length, 'Duplicate string keys');

  return audioStrings;
}

function audioFileName(key: string): string {
  assert(/^[\w-]+(:[\w-]+)?$/.test(key), `Unexpected string key: ${key}`);
  return `${key.replace(':', '.')}.mp3`;
}

/**
 * Exports the stored audio clips for the specified election and language in a
 * ZIP file on the USB drive. Each audio clip is saved as an MP3 file, and a
 * manifest CSV file is included listing all audio clips with the associated
 * text and context.
 */
export async function exportAudioFiles(
  store: ElectionDefinitionStore,
  electionId: ElectionId,
  usbDrive: UsbDrive,
  languageCode: LanguageCode,
  filename: string
): Promise<ExportDataResult> {
  const { election } = assertDefined(store.getElection(electionId));
  const audioStrings = loadStringsAndAudio(
    store,
    election,
    languageCode
  ).filter((audioString) => audioString.text !== undefined);

  const manifestRows = audioStrings.map((audioString) => ({
    ID: audioString.key,
    Context: audioString.context,
    Text: audioString.text,
    File: audioFileName(audioString.key),
  }));
  const files: Record<string, Buffer | string> = {
    [MANIFEST_FILE_NAME]: stringifyCsv(manifestRows, {
      header: true,
      bom: true,
    }),
  };
  const keysWithAudio = new Set(
    audioStrings
      .filter((audioString) => audioString.hasAudioClip)
      .map((audioString) => audioString.key)
  );
  for (const clip of store.getAudioClipsWithData(electionId, languageCode)) {
    if (!keysWithAudio.has(clip.key)) continue;
    files[audioFileName(clip.key)] = clip.audioData;
  }

  const exporter = buildExporter(usbDrive);
  return exporter.exportDataToUsbDrive('', filename, await createZip(files));
}

function isMp3(data: Buffer): boolean {
  const hasId3Tag = data.subarray(0, 3).toString('latin1') === 'ID3';
  const [firstByte, secondByte] = data;
  const hasLayer3FrameHeader =
    firstByte === 0xff &&
    secondByte !== undefined &&
    (secondByte & 0xe0) === 0xe0 &&
    (secondByte & 0x06) === 0x02;
  return hasId3Tag || hasLayer3FrameHeader;
}

/**
 * Imports audio clips from a ZIP file for the specified election and language,
 * replacing the existing audio clips in the store.
 */
export async function importAudioFiles(
  store: ElectionDefinitionStore,
  electionId: ElectionId,
  filePath: string,
  languageCode: LanguageCode
): Promise<AudioImportResult> {
  const file = await readFile(filePath, { maxSize: AUDIO_ZIP_MAX_SIZE });
  if (file.isErr()) return file;

  const zip = await openZip(file.ok()).catch(() => undefined);
  if (!zip) return err({ type: 'InvalidZip' });
  const entries = new Map(getEntries(zip).map((entry) => [entry.name, entry]));
  const manifest = entries.get(MANIFEST_FILE_NAME);
  if (!manifest) return err({ type: 'MissingManifest' });
  const manifestText = await readTextEntry(manifest).catch(() => undefined);
  if (manifestText === undefined) return err({ type: 'InvalidZip' });

  let rows: Array<Record<string, string>>;
  try {
    rows = parseCsv(manifestText, {
      columns: (header: string[]) =>
        header.map((column) => column.toLowerCase()),
      skipEmptyLines: true,
      skipRecordsWithEmptyValues: true,
    });
  } catch (error) {
    assert(error instanceof CsvError);
    return err({ type: 'ManifestParseError', error });
  }

  const [firstRow] = rows;
  if (!firstRow) return err({ type: 'ManifestEmpty' });
  const missingColumns = REQUIRED_COLUMNS.filter(
    (column) => !(column.toLowerCase() in firstRow)
  );
  if (missingColumns.length > 0) {
    return err({ type: 'ManifestMissingColumns', columns: missingColumns });
  }

  const { election } = assertDefined(store.getElection(electionId));
  const audioStringsByKey = new Map(
    loadStringsAndAudio(store, election, languageCode).map((audioString) => [
      audioString.key,
      audioString,
    ])
  );

  const clips: AudioClip[] = [];
  const invalidEntries: InvalidAudioEntry[] = [];
  const seenKeys = new Set<string>();
  for (const row of rows) {
    const key = assertDefined(row['id']);
    if (seenKeys.has(key)) {
      invalidEntries.push({ key, reason: 'DuplicateKey' });
      continue;
    }

    const text = audioStringsByKey.get(key)?.text;
    if (text === undefined) {
      invalidEntries.push({ key, reason: 'InvalidKey' });
      continue;
    }

    seenKeys.add(key);
    if (row['text'] !== text) {
      invalidEntries.push({ key, reason: 'TextMismatch' });
      continue;
    }

    const fileName = audioFileName(key);
    const audioFile = entries.get(fileName);
    if (!audioFile) continue;

    const audioData = await readEntry(audioFile).catch(() => undefined);
    if (!audioData || !isMp3(audioData)) {
      invalidEntries.push({ fileName, reason: 'InvalidAudioFile' });
      continue;
    }

    clips.push({ key, text, audioData });
  }

  const fileNamesInManifest = new Set([...seenKeys].map(audioFileName));
  for (const fileName of entries.keys()) {
    if (
      fileName.toLowerCase().endsWith('.mp3') &&
      !basename(fileName).startsWith('.') &&
      !fileNamesInManifest.has(fileName)
    ) {
      invalidEntries.push({ fileName, reason: 'UnmatchedAudioFile' });
    }
  }
  if (invalidEntries.length > 0) {
    return err({ type: 'InvalidEntries', entries: invalidEntries });
  }

  const loadedKeys = new Set(clips.map((clip) => clip.key));
  const numRemoved = [...audioStringsByKey.values()].filter(
    (audioString) =>
      audioString.hasAudioClip && !loadedKeys.has(audioString.key)
  ).length;

  store.updateAudioClips(electionId, languageCode, clips);
  return ok({ numLoaded: clips.length, numRemoved });
}

/**
 * Loads the stored audio clips for all strings exported in an election package.
 * Errors if any audio clips are missing.
 */
export function loadAudioForElectionPackage(
  store: ElectionDefinitionStore,
  election: Election
): {
  uiStringAudioIds: UiStringAudioIdsPackage;
  uiStringAudioClips: Readable;
} {
  const uiStringAudioIds: UiStringAudioIdsPackage = {};
  const clips: Array<{ languageCode: LanguageCode; key: string }> = [];
  const { languageCodes } = assertDefined(store.getElectionInfo());
  for (const languageCode of languageCodes) {
    for (const { key, hasAudioClip } of loadStringsAndAudio(
      store,
      election,
      languageCode
    )) {
      assert(hasAudioClip, `Missing audio clip: ${languageCode} ${key}`);
      setUiStringAudioIds(
        uiStringAudioIds,
        languageCode,
        deserializeStringKey(key),
        [key]
      );
      clips.push({ languageCode, key });
    }
  }

  function* generateClips() {
    for (const { languageCode, key } of clips) {
      const clip: UiStringAudioClip = {
        dataBase64: assertDefined(
          store.getAudioClipData(election.id, languageCode, key)
        ).toString('base64'),
        id: key,
        languageCode,
      };
      yield `${JSON.stringify(clip)}\n`;
    }
  }

  return {
    uiStringAudioIds,
    uiStringAudioClips: Readable.from(generateClips()),
  };
}
