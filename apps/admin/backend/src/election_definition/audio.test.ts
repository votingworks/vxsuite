import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { describe, expect, test } from 'vitest';
import { assertDefined, DateWithoutTime, err } from '@votingworks/basics';
import type { ElectionInfoUpdate } from '@votingworks/election-definition-backend';
import {
  makeTemporaryDirectory,
  makeTemporaryFile,
} from '@votingworks/fixtures';
import {
  DEFAULT_SYSTEM_SETTINGS,
  type Election,
  LanguageCode,
} from '@votingworks/types';
import {
  createMockUsbDrive,
  type MockUsbDrive,
} from '@votingworks/usb-drive/mocks';
import { createZip, getEntries, openZip, readEntry } from '@votingworks/utils';
import { forEachUiString } from '@votingworks/backend';
import { parse as parseCsv } from 'csv-parse/sync';
import { stringify as stringifyCsv } from 'csv-stringify/sync';
import { Store } from '../store.ts';
import type { ElectionDefinitionStore } from './store.ts';
import {
  type AudioImportError,
  type AudioString,
  exportAudioFiles,
  importAudioFiles,
  loadAudioForElectionPackage,
  loadStringsAndAudio,
} from './audio.ts';
import {
  loadStringsAndTranslations,
  loadTranslatedStringsForElectionPackage,
} from './translations.ts';

const ELECTION_ID = 'election-1';
const { ENGLISH, SPANISH } = LanguageCode;

const ELECTION_INFO: ElectionInfoUpdate = {
  electionId: ELECTION_ID,
  type: 'general',
  primaryType: null,
  date: new DateWithoutTime('2026-11-03'),
  title: 'General Election',
  state: 'State of Hamilton',
  jurisdictionName: 'Franklin County',
  seal: '<svg>seal</svg>',
  languageCodes: [ENGLISH, SPANISH],
};

const MP3_WITH_ID3_TAG = Buffer.from('ID3 title clip');
const MP3_WITH_FRAME_SYNC = Buffer.from([0xff, 0xfb, 0x90, 0x00]);

type ManifestRow = Record<string, string>;

function setupStore(): ElectionDefinitionStore {
  const store = Store.memoryStore(makeTemporaryDirectory()).electionDefinition;
  store.createInProgressElection(
    ELECTION_INFO,
    DEFAULT_SYSTEM_SETTINGS,
    'VxDefaultBallot'
  );
  store
    .updateDistricts({
      electionId: ELECTION_ID,
      newDistricts: [{ id: 'district-1', name: 'District 1' }],
    })
    .unsafeUnwrap();
  store
    .updateParties({
      electionId: ELECTION_ID,
      newParties: [
        {
          id: 'party-1',
          name: 'Federalist',
          fullName: 'Federalist Party',
          abbrev: 'Fed.',
        },
      ],
    })
    .unsafeUnwrap();
  store
    .createPrecinct({
      electionId: ELECTION_ID,
      newPrecinct: {
        id: 'precinct-1',
        name: 'Precinct 1',
        districtIds: ['district-1'],
      },
    })
    .unsafeUnwrap();
  return store;
}

function createMayorContest(store: ElectionDefinitionStore): void {
  store
    .createContest({
      electionId: ELECTION_ID,
      newContest: {
        id: 'mayor',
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
          },
        ],
      },
    })
    .unsafeUnwrap();
}

function loadElection(store: ElectionDefinitionStore): Election {
  return assertDefined(store.getElection(ELECTION_ID)).election;
}

function translateAllStrings(
  store: ElectionDefinitionStore,
  exceptKeys: string[] = []
): void {
  store.updateTranslations(
    ELECTION_ID,
    SPANISH,
    Object.values(
      loadStringsAndTranslations(store, loadElection(store), SPANISH)
    )
      .flat()
      .map((string) => ({
        ...string,
        translatedText: exceptKeys.includes(string.key)
          ? undefined
          : `es: ${string.englishText}`,
      }))
  );
}

function setupUsbDrive(): MockUsbDrive {
  const mockUsbDrive = createMockUsbDrive();
  mockUsbDrive.insertUsbDrive({});
  mockUsbDrive.usbDrive.sync.expectRepeatedCallsWith().resolves();
  return mockUsbDrive;
}

async function exportZip(
  store: ElectionDefinitionStore,
  languageCode: LanguageCode = ENGLISH
): Promise<{
  rawManifest: string;
  rows: ManifestRow[];
  files: Map<string, Buffer>;
}> {
  const result = await exportAudioFiles(
    store,
    ELECTION_ID,
    setupUsbDrive().usbDrive,
    languageCode,
    'audio.zip'
  );
  const filePath = assertDefined(result.unsafeUnwrap()[0]);
  const entries = getEntries(await openZip(readFileSync(filePath)));
  const files = new Map<string, Buffer>();
  let rawManifest = '';
  for (const entry of entries) {
    if (entry.name === 'manifest.csv') {
      rawManifest = (await readEntry(entry)).toString('utf8');
    } else {
      files.set(entry.name, await readEntry(entry));
    }
  }
  const rows: ManifestRow[] = parseCsv(rawManifest, {
    bom: true,
    columns: true,
  });
  return { rawManifest, rows, files };
}

async function writeZip(
  manifest: object[] | string,
  files: Record<string, Buffer> = {}
): Promise<string> {
  return makeTemporaryFile({
    content: await createZip({
      'manifest.csv':
        typeof manifest === 'string'
          ? manifest
          : stringifyCsv(manifest, { header: true }),
      ...files,
    }),
  });
}

function findAudioString(
  audioStrings: AudioString[],
  key: string
): AudioString | undefined {
  return audioStrings.find((audioString) => audioString.key === key);
}

function findRow(rows: ManifestRow[], id: string): ManifestRow | undefined {
  return rows.find((row) => row['ID'] === id);
}

const ZIP_ENTRY_NAME_TO_UNCOMPRESSED_SIZE_OFFSET = 22;

async function writeZipWithDamagedEntry(
  files: Record<string, Buffer | string>,
  damagedEntryName: string
): Promise<string> {
  const zip = await createZip(files);
  const sizeOffset =
    zip.lastIndexOf(damagedEntryName) -
    ZIP_ENTRY_NAME_TO_UNCOMPRESSED_SIZE_OFFSET;
  zip.writeUInt32LE(zip.readUInt32LE(sizeOffset) + 1, sizeOffset);
  return makeTemporaryFile({ content: zip });
}

function audioStatuses(
  store: ElectionDefinitionStore,
  languageCode: LanguageCode = ENGLISH
): Map<string, boolean> {
  return new Map(
    loadStringsAndAudio(store, loadElection(store), languageCode).map(
      (audioString) => [audioString.key, audioString.hasAudioClip]
    )
  );
}

const TITLE_ROW: ManifestRow = {
  ID: 'electionTitle',
  Context: 'Election Title',
  Text: 'General Election',
  File: 'electionTitle.mp3',
};
const STATE_ROW: ManifestRow = {
  ID: 'stateName',
  Context: 'State Name',
  Text: 'State of Hamilton',
  File: 'stateName.mp3',
};
const DISTRICT_ROW: ManifestRow = {
  ID: 'districtName:district-1',
  Context: 'District Name',
  Text: 'District 1',
  File: 'districtName.district-1.mp3',
};

describe('loadStringsAndAudio', () => {
  test('lists the English election and app strings, including computed ones', () => {
    const store = setupStore();
    const audioStrings = loadStringsAndAudio(
      store,
      loadElection(store),
      ENGLISH
    );
    expect(audioStrings.slice(0, 10)).toEqual([
      {
        key: 'ballotLanguage:en',
        context: 'Ballot Language',
        englishText: 'English',
        text: 'English',
        hasAudioClip: false,
      },
      {
        key: 'jurisdictionName',
        context: 'Jurisdiction Name',
        englishText: 'Franklin County',
        text: 'Franklin County',
        hasAudioClip: false,
      },
      {
        key: 'districtName:district-1',
        context: 'District Name',
        englishText: 'District 1',
        text: 'District 1',
        hasAudioClip: false,
      },
      {
        key: 'electionDate',
        context: 'Election Date',
        englishText: 'November 3, 2026',
        text: 'November 3, 2026',
        hasAudioClip: false,
      },
      {
        key: 'electionTitle',
        context: 'Election Title',
        englishText: 'General Election',
        text: 'General Election',
        hasAudioClip: false,
      },
      {
        key: 'partyFullName:party-1',
        context: 'Party Full Name',
        englishText: 'Federalist Party',
        text: 'Federalist Party',
        hasAudioClip: false,
      },
      {
        key: 'partyName:party-1',
        context: 'Party Short Name',
        englishText: 'Federalist',
        text: 'Federalist',
        hasAudioClip: false,
      },
      {
        key: 'precinctName:precinct-1',
        context: 'Precinct Name',
        englishText: 'Precinct 1',
        text: 'Precinct 1',
        hasAudioClip: false,
      },
      {
        key: 'stateName',
        context: 'State Name',
        englishText: 'State of Hamilton',
        text: 'State of Hamilton',
        hasAudioClip: false,
      },
      {
        key: 'audioFeedbackRate75Percent',
        context: 'VxSuite Interface',
        englishText: '75% speech rate',
        text: '75% speech rate',
        hasAudioClip: false,
      },
    ]);
    expect(audioStrings.map((audioString) => audioString.key)).not.toContain(
      'hmpbOfficialBallot'
    );
  });

  test('lists the translated strings for another language', () => {
    const store = setupStore();
    translateAllStrings(store);
    const audioStrings = loadStringsAndAudio(
      store,
      loadElection(store),
      SPANISH
    );
    expect(findAudioString(audioStrings, 'electionDate')).toEqual({
      key: 'electionDate',
      context: 'Election Date',
      englishText: 'November 3, 2026',
      text: '3 de noviembre de 2026',
      hasAudioClip: false,
    });
    expect(findAudioString(audioStrings, 'electionTitle')).toEqual({
      key: 'electionTitle',
      context: 'Election Title',
      englishText: 'General Election',
      text: 'es: General Election',
      hasAudioClip: false,
    });
    expect(findAudioString(audioStrings, 'audioFeedbackRate75Percent')).toEqual(
      {
        key: 'audioFeedbackRate75Percent',
        context: 'VxSuite Interface',
        englishText: '75% speech rate',
        text: 'es: 75% speech rate',
        hasAudioClip: false,
      }
    );
  });

  test('lists candidate names in English only when they are not transliterated', () => {
    const store = setupStore();
    createMayorContest(store);
    translateAllStrings(store);

    expect(
      loadStringsAndAudio(store, loadElection(store), ENGLISH).filter(
        (audioString) => audioString.key.startsWith('candidateName:')
      )
    ).toEqual([
      {
        key: 'candidateName:candidate-1',
        context: 'Candidate Name: Mayor',
        englishText: 'Ada Lovelace',
        text: 'Ada Lovelace',
        hasAudioClip: false,
      },
    ]);
    const spanishKeys = loadStringsAndAudio(
      store,
      loadElection(store),
      SPANISH
    ).map((audioString) => audioString.key);
    expect(spanishKeys).toContain('contestTitle:mayor');
    expect(spanishKeys).not.toContain('candidateName:candidate-1');
  });

  test('treats a clip as missing once its text changes', async () => {
    const store = setupStore();
    (
      await importAudioFiles(
        store,
        ELECTION_ID,
        await writeZip([TITLE_ROW, STATE_ROW, DISTRICT_ROW], {
          'electionTitle.mp3': MP3_WITH_ID3_TAG,
          'stateName.mp3': MP3_WITH_ID3_TAG,
          'districtName.district-1.mp3': MP3_WITH_ID3_TAG,
        }),
        ENGLISH
      )
    ).unsafeUnwrap();

    store.updateInProgressElectionInfo({
      ...ELECTION_INFO,
      title: 'Special Election',
    });
    store
      .updateDistricts({
        electionId: ELECTION_ID,
        deletedDistrictIds: ['district-1'],
      })
      .unsafeUnwrap();

    const statuses = audioStatuses(store);
    expect(statuses.get('electionTitle')).toEqual(false);
    expect(statuses.get('stateName')).toEqual(true);
    expect(statuses.has('districtName:district-1')).toEqual(false);
    const { files } = await exportZip(store);
    expect([...files.keys()]).toEqual(['stateName.mp3']);
  });

  test.each([ENGLISH, SPANISH])(
    'lists the same strings and text as the election package for %s',
    (languageCode) => {
      const store = setupStore();
      createMayorContest(store);
      translateAllStrings(store);
      const { appStrings, electionStrings } =
        loadTranslatedStringsForElectionPackage(
          store,
          loadElection(store)
        ).unsafeUnwrap();
      const packageStrings: Array<[string, string]> = [];
      for (const uiStrings of [electionStrings, appStrings]) {
        forEachUiString(uiStrings, (string) => {
          if (string.languageCode !== languageCode) return;
          packageStrings.push([
            typeof string.stringKey === 'string'
              ? string.stringKey
              : string.stringKey.join(':'),
            string.stringInLanguage,
          ]);
        });
      }

      const audioStrings = loadStringsAndAudio(
        store,
        loadElection(store),
        languageCode
      ).map((audioString) => [audioString.key, audioString.text]);
      expect(audioStrings.toSorted()).toEqual(packageStrings.toSorted());
    }
  );

  test('keeps strings that are missing a translation, without text or audio', async () => {
    const store = setupStore();
    translateAllStrings(store);
    (
      await importAudioFiles(
        store,
        ELECTION_ID,
        await writeZip(
          [
            { ...TITLE_ROW, Text: 'es: General Election' },
            { ...STATE_ROW, Text: 'es: State of Hamilton' },
          ],
          {
            'electionTitle.mp3': MP3_WITH_ID3_TAG,
            'stateName.mp3': MP3_WITH_ID3_TAG,
          }
        ),
        SPANISH
      )
    ).unsafeUnwrap();
    translateAllStrings(store, ['electionTitle', 'number0']);

    const entries = loadStringsAndAudio(store, loadElection(store), SPANISH);
    expect(findAudioString(entries, 'electionTitle')).toEqual({
      key: 'electionTitle',
      context: 'Election Title',
      englishText: 'General Election',
      text: undefined,
      hasAudioClip: false,
    });
    expect(findAudioString(entries, 'number0')).toEqual({
      key: 'number0',
      context: 'VxSuite Interface',
      englishText: '0',
      text: undefined,
      hasAudioClip: false,
    });
    expect(findAudioString(entries, 'stateName')).toEqual({
      key: 'stateName',
      context: 'State Name',
      englishText: 'State of Hamilton',
      text: 'es: State of Hamilton',
      hasAudioClip: true,
    });
  });

  test('omits strings with no English text', () => {
    const store = setupStore();
    store.updateInProgressElectionInfo({ ...ELECTION_INFO, state: '' });

    const englishEntries = loadStringsAndAudio(
      store,
      loadElection(store),
      ENGLISH
    );
    expect(findAudioString(englishEntries, 'stateName')).toBeUndefined();
    expect(findAudioString(englishEntries, 'electionTitle')).toEqual({
      key: 'electionTitle',
      context: 'Election Title',
      englishText: 'General Election',
      text: 'General Election',
      hasAudioClip: false,
    });

    const spanishEntries = loadStringsAndAudio(
      store,
      loadElection(store),
      SPANISH
    );
    expect(findAudioString(spanishEntries, 'stateName')).toBeUndefined();
    expect(findAudioString(spanishEntries, 'electionTitle')).toEqual({
      key: 'electionTitle',
      context: 'Election Title',
      englishText: 'General Election',
      text: undefined,
      hasAudioClip: false,
    });
  });
});

describe('exportAudioFiles', () => {
  test('writes a manifest with a row and file name per string and no clips', async () => {
    const store = setupStore();
    const { rawManifest, rows, files } = await exportZip(store);
    expect(rawManifest.charCodeAt(0)).toEqual(0xfeff);
    expect(rawManifest.slice(1).startsWith('ID,Context,Text,File\n')).toEqual(
      true
    );
    expect(findRow(rows, 'audioFeedbackRate75Percent')).toEqual({
      ID: 'audioFeedbackRate75Percent',
      Context: 'VxSuite Interface',
      Text: '75% speech rate',
      File: 'audioFeedbackRate75Percent.mp3',
    });
    expect(findRow(rows, 'districtName:district-1')).toEqual(DISTRICT_ROW);
    expect(findRow(rows, 'electionTitle')).toEqual(TITLE_ROW);
    expect(files.size).toEqual(0);
  });

  test('writes the translated text for other languages', async () => {
    const store = setupStore();
    translateAllStrings(store);
    const { rows } = await exportZip(store, SPANISH);
    expect(findRow(rows, 'electionTitle')).toEqual({
      ID: 'electionTitle',
      Context: 'Election Title',
      Text: 'es: General Election',
      File: 'electionTitle.mp3',
    });
  });

  test('leaves out strings that are missing a translation', async () => {
    const store = setupStore();
    translateAllStrings(store, ['electionTitle']);
    const { rows } = await exportZip(store, SPANISH);
    expect(findRow(rows, 'electionTitle')).toBeUndefined();
    expect(findRow(rows, 'stateName')).toEqual({
      ID: 'stateName',
      Context: 'State Name',
      Text: 'es: State of Hamilton',
      File: 'stateName.mp3',
    });
  });
});

describe('importAudioFiles', () => {
  test('round trips clips through export, adding files, and import', async () => {
    const store = setupStore();
    const { rawManifest } = await exportZip(store);
    const filePath = await writeZip(rawManifest, {
      'electionTitle.mp3': MP3_WITH_ID3_TAG,
      'districtName.district-1.mp3': MP3_WITH_FRAME_SYNC,
      'notes.txt': Buffer.from('recorded by the clerk'),
      '__MACOSX/._electionTitle.mp3': Buffer.from('Mac OS X'),
      '.hidden.mp3': MP3_WITH_ID3_TAG,
    });
    expect(
      (await importAudioFiles(store, ELECTION_ID, filePath, ENGLISH)).ok()
    ).toEqual({ numLoaded: 2, numRemoved: 0 });
    const statuses = audioStatuses(store);
    expect(statuses.get('electionTitle')).toEqual(true);
    expect(statuses.get('districtName:district-1')).toEqual(true);
    expect(statuses.get('stateName')).toEqual(false);

    const { files } = await exportZip(store);
    expect([...files.keys()].sort()).toEqual([
      'districtName.district-1.mp3',
      'electionTitle.mp3',
    ]);
    expect(files.get('electionTitle.mp3')).toEqual(MP3_WITH_ID3_TAG);
    expect(files.get('districtName.district-1.mp3')).toEqual(
      MP3_WITH_FRAME_SYNC
    );
  });

  test('loads clips for a translated language and keeps languages independent', async () => {
    const store = setupStore();
    translateAllStrings(store);
    const { rows } = await exportZip(store, SPANISH);
    const filePath = await writeZip(rows, {
      'electionTitle.mp3': MP3_WITH_ID3_TAG,
    });
    expect(
      (await importAudioFiles(store, ELECTION_ID, filePath, SPANISH)).ok()
    ).toEqual({ numLoaded: 1, numRemoved: 0 });
    expect(audioStatuses(store, SPANISH).get('electionTitle')).toEqual(true);
    expect(audioStatuses(store, ENGLISH).get('electionTitle')).toEqual(false);

    (
      await importAudioFiles(
        store,
        ELECTION_ID,
        await writeZip([TITLE_ROW], {
          'electionTitle.mp3': MP3_WITH_FRAME_SYNC,
        }),
        ENGLISH
      )
    ).unsafeUnwrap();
    expect(
      (await exportZip(store, SPANISH)).files.get('electionTitle.mp3')
    ).toEqual(MP3_WITH_ID3_TAG);
    expect(
      (await exportZip(store, ENGLISH)).files.get('electionTitle.mp3')
    ).toEqual(MP3_WITH_FRAME_SYNC);
  });

  test('accepts any header case, extra columns, and any column order', async () => {
    const store = setupStore();
    const filePath = await writeZip(
      [
        {
          file: 'title.mp3',
          Notes: 'recorded by the clerk',
          TEXT: 'General Election',
          id: 'electionTitle',
        },
      ],
      { 'electionTitle.mp3': MP3_WITH_ID3_TAG }
    );
    expect(
      (await importAudioFiles(store, ELECTION_ID, filePath, ENGLISH)).ok()
    ).toEqual({ numLoaded: 1, numRemoved: 0 });
    expect(audioStatuses(store).get('electionTitle')).toEqual(true);
  });

  test('replaces all saved clips for the language', async () => {
    const store = setupStore();
    (
      await importAudioFiles(
        store,
        ELECTION_ID,
        await writeZip([TITLE_ROW, STATE_ROW, DISTRICT_ROW], {
          'electionTitle.mp3': MP3_WITH_ID3_TAG,
          'stateName.mp3': MP3_WITH_ID3_TAG,
          'districtName.district-1.mp3': MP3_WITH_ID3_TAG,
        }),
        ENGLISH
      )
    ).unsafeUnwrap();
    expect(
      (
        await importAudioFiles(
          store,
          ELECTION_ID,
          await writeZip([TITLE_ROW, STATE_ROW], {
            'stateName.mp3': MP3_WITH_FRAME_SYNC,
          }),
          ENGLISH
        )
      ).ok()
    ).toEqual({
      numLoaded: 1,
      numRemoved: 2,
    });

    expect(store.getAudioClipsWithText(ELECTION_ID, ENGLISH)).toEqual([
      { key: 'stateName', text: 'State of Hamilton' },
    ]);
    const { files } = await exportZip(store);
    expect([...files.entries()]).toEqual([
      ['stateName.mp3', MP3_WITH_FRAME_SYNC],
    ]);
  });

  test('does not count a clip with outdated text as removed', async () => {
    const store = setupStore();
    (
      await importAudioFiles(
        store,
        ELECTION_ID,
        await writeZip([TITLE_ROW, STATE_ROW], {
          'electionTitle.mp3': MP3_WITH_ID3_TAG,
          'stateName.mp3': MP3_WITH_ID3_TAG,
        }),
        ENGLISH
      )
    ).unsafeUnwrap();
    store.updateInProgressElectionInfo({
      ...ELECTION_INFO,
      title: 'Special Election',
    });

    expect(
      (
        await importAudioFiles(
          store,
          ELECTION_ID,
          await writeZip([{ ...TITLE_ROW, Text: 'Special Election' }], {}),
          ENGLISH
        )
      ).ok()
    ).toEqual({ numLoaded: 0, numRemoved: 1 });
    expect(store.getAudioClipsWithText(ELECTION_ID, ENGLISH)).toEqual([]);
  });

  test('finds clips by the file name for the ID without a File column', async () => {
    const store = setupStore();
    const filePath = await writeZip(
      [
        { ID: 'electionTitle', Text: 'General Election' },
        { ID: 'stateName', Text: 'State of Hamilton' },
      ],
      { 'electionTitle.mp3': MP3_WITH_ID3_TAG }
    );
    expect(
      (await importAudioFiles(store, ELECTION_ID, filePath, ENGLISH)).ok()
    ).toEqual({ numLoaded: 1, numRemoved: 0 });
    expect(store.getAudioClipsWithText(ELECTION_ID, ENGLISH)).toEqual([
      { key: 'electionTitle', text: 'General Election' },
    ]);
  });

  test('rejects the whole file when audio files match no manifest row', async () => {
    const store = setupStore();
    (
      await importAudioFiles(
        store,
        ELECTION_ID,
        await writeZip([STATE_ROW], { 'stateName.mp3': MP3_WITH_ID3_TAG }),
        ENGLISH
      )
    ).unsafeUnwrap();
    const filePath = await writeZip([TITLE_ROW, STATE_ROW], {
      'electionTitle.mp3': MP3_WITH_ID3_TAG,
      'state.mp3': MP3_WITH_ID3_TAG,
      'jurisdictionName.mp3': MP3_WITH_ID3_TAG,
      'districtName.district-1.MP3': MP3_WITH_ID3_TAG,
      'clips/stateName.mp3': MP3_WITH_ID3_TAG,
    });
    expect(
      await importAudioFiles(store, ELECTION_ID, filePath, ENGLISH)
    ).toEqual(
      err({
        type: 'InvalidEntries',
        entries: [
          { fileName: 'state.mp3', reason: 'UnmatchedAudioFile' },
          { fileName: 'jurisdictionName.mp3', reason: 'UnmatchedAudioFile' },
          {
            fileName: 'districtName.district-1.MP3',
            reason: 'UnmatchedAudioFile',
          },
          { fileName: 'clips/stateName.mp3', reason: 'UnmatchedAudioFile' },
        ],
      })
    );
    expect(store.getAudioClipsWithText(ELECTION_ID, ENGLISH)).toEqual([
      { key: 'stateName', text: 'State of Hamilton' },
    ]);
  });

  test('rejects the whole file and lists every row that cannot be used', async () => {
    const store = setupStore();
    (
      await importAudioFiles(
        store,
        ELECTION_ID,
        await writeZip([STATE_ROW], { 'stateName.mp3': MP3_WITH_ID3_TAG }),
        ENGLISH
      )
    ).unsafeUnwrap();
    const filePath = await writeZip(
      [
        { ...TITLE_ROW, Text: 'Special Election' },
        STATE_ROW,
        DISTRICT_ROW,
        {
          ID: 'contestTitle:no-such-contest',
          Text: 'Mayor',
          File: 'mayor.mp3',
        },
        {
          ID: 'jurisdictionName',
          Text: 'Franklin County',
          File: 'jurisdictionName.mp3',
        },
        { ID: 'not a key', Text: 'Mayor', File: 'mayor.mp3' },
        { ID: 'number1', Text: '1', File: 'number1.mp3' },
        { ID: 'buttonOkay', Text: 'Okay', File: 'buttonOkay.mp3' },
        {
          ID: 'electionDate',
          Text: 'November 3, 2026',
          File: 'electionDate.mp3',
        },
        {
          ID: 'electionDate',
          Text: 'November 3, 2026',
          File: 'electionDate.mp3',
        },
      ],
      {
        'stateName.mp3': Buffer.from('RIFF wave'),
        'districtName.district-1.mp3': Buffer.from([0xff]),
        'jurisdictionName.mp3': Buffer.from([0xff, 0x1f]),
        'number1.mp3': Buffer.from([0xff, 0xfe]),
        'buttonOkay.mp3': Buffer.from([0xff, 0xf1]),
        'electionDate.mp3': MP3_WITH_FRAME_SYNC,
        'electionTitle.mp3': MP3_WITH_ID3_TAG,
        'contestTitle.no-such-contest.mp3': MP3_WITH_ID3_TAG,
        'extra.mp3': MP3_WITH_ID3_TAG,
      }
    );
    expect(
      await importAudioFiles(store, ELECTION_ID, filePath, ENGLISH)
    ).toEqual(
      err({
        type: 'InvalidEntries',
        entries: [
          { key: 'electionTitle', reason: 'TextMismatch' },
          { fileName: 'stateName.mp3', reason: 'InvalidAudioFile' },
          {
            fileName: 'districtName.district-1.mp3',
            reason: 'InvalidAudioFile',
          },
          { key: 'contestTitle:no-such-contest', reason: 'InvalidKey' },
          { fileName: 'jurisdictionName.mp3', reason: 'InvalidAudioFile' },
          { key: 'not a key', reason: 'InvalidKey' },
          { fileName: 'number1.mp3', reason: 'InvalidAudioFile' },
          { fileName: 'buttonOkay.mp3', reason: 'InvalidAudioFile' },
          { key: 'electionDate', reason: 'DuplicateKey' },
          {
            fileName: 'contestTitle.no-such-contest.mp3',
            reason: 'UnmatchedAudioFile',
          },
          { fileName: 'extra.mp3', reason: 'UnmatchedAudioFile' },
        ],
      })
    );
    expect(store.getAudioClipsWithText(ELECTION_ID, ENGLISH)).toEqual([
      { key: 'stateName', text: 'State of Hamilton' },
    ]);
  });

  test('rejects rows whose translation is outdated or missing', async () => {
    const store = setupStore();
    translateAllStrings(store, ['stateName']);
    const filePath = await writeZip(
      [
        { ...TITLE_ROW, Text: 'Elección General' },
        { ...STATE_ROW, Text: 'es: State of Hamilton' },
        { ...DISTRICT_ROW, Text: 'es: District 1' },
      ],
      {
        'electionTitle.mp3': MP3_WITH_ID3_TAG,
        'stateName.mp3': MP3_WITH_ID3_TAG,
        'districtName.district-1.mp3': MP3_WITH_ID3_TAG,
      }
    );
    expect(
      await importAudioFiles(store, ELECTION_ID, filePath, SPANISH)
    ).toEqual(
      err({
        type: 'InvalidEntries',
        entries: [
          { key: 'electionTitle', reason: 'TextMismatch' },
          { key: 'stateName', reason: 'InvalidKey' },
          { fileName: 'stateName.mp3', reason: 'UnmatchedAudioFile' },
        ],
      })
    );
    expect(store.getAudioClipsWithText(ELECTION_ID, SPANISH)).toEqual([]);
  });

  test('deleting the election deletes its clips', async () => {
    const store = setupStore();
    (
      await importAudioFiles(
        store,
        ELECTION_ID,
        await writeZip([TITLE_ROW], { 'electionTitle.mp3': MP3_WITH_ID3_TAG }),
        ENGLISH
      )
    ).unsafeUnwrap();
    expect(store.getAudioClipsWithText(ELECTION_ID, ENGLISH)).toHaveLength(1);
    store.deleteInProgressElection();
    expect(store.getAudioClipsWithText(ELECTION_ID, ENGLISH)).toHaveLength(0);
  });

  const MANIFEST_ERROR_CASES: Array<{
    name: string;
    manifest: string;
    expected: Partial<AudioImportError>;
  }> = [
    {
      name: 'an unparseable manifest',
      manifest: 'ID,Text,File\n"electionTitle,General Election,a.mp3\n',
      expected: { type: 'ManifestParseError' },
    },
    {
      name: 'a manifest with no rows',
      manifest: 'ID,Text,File\n',
      expected: { type: 'ManifestEmpty' },
    },
    {
      name: 'a manifest with only blank rows',
      manifest: 'ID,Text,File\n\n,,\n',
      expected: { type: 'ManifestEmpty' },
    },
    {
      name: 'a manifest missing columns',
      manifest: 'Context,File\nElection Title,a.mp3\n',
      expected: { type: 'ManifestMissingColumns', columns: ['ID', 'Text'] },
    },
  ];

  test.each(MANIFEST_ERROR_CASES)(
    'rejects $name',
    async ({ manifest, expected }) => {
      const store = setupStore();
      const filePath = makeTemporaryFile({
        content: await createZip({ 'manifest.csv': manifest }),
      });
      const result = await importAudioFiles(
        store,
        ELECTION_ID,
        filePath,
        ENGLISH
      );
      expect(result.err()).toMatchObject(expected);
      expect(store.getAudioClipsWithText(ELECTION_ID, ENGLISH)).toEqual([]);
    }
  );

  test('rejects a file that cannot be read, is not a zip, or has no manifest', async () => {
    const store = setupStore();
    expect(
      (
        await importAudioFiles(store, ELECTION_ID, '/nonexistent.zip', ENGLISH)
      ).err()?.type
    ).toEqual('OpenFileError');
    expect(
      await importAudioFiles(
        store,
        ELECTION_ID,
        makeTemporaryFile({ content: 'not a zip' }),
        ENGLISH
      )
    ).toEqual(err({ type: 'InvalidZip' }));
    expect(
      await importAudioFiles(
        store,
        ELECTION_ID,
        makeTemporaryFile({
          content: await createZip({ 'electionTitle.mp3': MP3_WITH_ID3_TAG }),
        }),
        ENGLISH
      )
    ).toEqual(err({ type: 'MissingManifest' }));
  });

  test('rejects a zip with a damaged manifest or audio file', async () => {
    const store = setupStore();
    const files: Record<string, Buffer | string> = {
      'manifest.csv': 'ID,Text\nelectionTitle,General Election\n',
      'electionTitle.mp3': MP3_WITH_ID3_TAG,
    };
    expect(
      await importAudioFiles(
        store,
        ELECTION_ID,
        await writeZipWithDamagedEntry(files, 'manifest.csv'),
        ENGLISH
      )
    ).toEqual(err({ type: 'InvalidZip' }));
    expect(
      await importAudioFiles(
        store,
        ELECTION_ID,
        await writeZipWithDamagedEntry(files, 'electionTitle.mp3'),
        ENGLISH
      )
    ).toEqual(
      err({
        type: 'InvalidEntries',
        entries: [
          { fileName: 'electionTitle.mp3', reason: 'InvalidAudioFile' },
        ],
      })
    );
    expect(store.getAudioClipsWithText(ELECTION_ID, ENGLISH)).toEqual([]);
  });
});

describe('loadAudioForElectionPackage', () => {
  test('lists the saved clips for every language, identified by string key', async () => {
    const store = setupStore();
    translateAllStrings(store);
    for (const languageCode of [ENGLISH, SPANISH]) {
      store.updateAudioClips(
        ELECTION_ID,
        languageCode,
        loadStringsAndAudio(store, loadElection(store), languageCode).map(
          ({ key, text: stringText }) => ({
            key,
            text: assertDefined(stringText),
            audioData:
              key === 'electionTitle' ? MP3_WITH_ID3_TAG : MP3_WITH_FRAME_SYNC,
          })
        )
      );
    }

    const { uiStringAudioIds, uiStringAudioClips } =
      loadAudioForElectionPackage(store, loadElection(store));
    expect(uiStringAudioIds).toMatchObject({
      en: {
        districtName: { 'district-1': ['districtName:district-1'] },
        electionTitle: ['electionTitle'],
      },
      'es-US': {
        districtName: { 'district-1': ['districtName:district-1'] },
        electionTitle: ['electionTitle'],
      },
    });
    const clips = (await text(uiStringAudioClips)).split('\n');
    expect(clips).toHaveLength(
      loadStringsAndAudio(store, loadElection(store), ENGLISH).length * 2 + 1
    );
    expect(clips).toEqual(
      expect.arrayContaining([
        '{"dataBase64":"//uQAA==","id":"districtName:district-1","languageCode":"en"}',
        '{"dataBase64":"SUQzIHRpdGxlIGNsaXA=","id":"electionTitle","languageCode":"en"}',
        '{"dataBase64":"//uQAA==","id":"districtName:district-1","languageCode":"es-US"}',
        '{"dataBase64":"SUQzIHRpdGxlIGNsaXA=","id":"electionTitle","languageCode":"es-US"}',
        '',
      ])
    );
  });
});
