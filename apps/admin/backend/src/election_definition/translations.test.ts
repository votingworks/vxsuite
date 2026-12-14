import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { describe, expect, test } from 'vitest';
import { assertDefined, DateWithoutTime, err } from '@votingworks/basics';
import type { ElectionInfoUpdate } from '@votingworks/election-definition-backend';
import {
  makeTemporaryDirectory,
  makeTemporaryFile,
} from '@votingworks/fixtures';
import {
  DEFAULT_SYSTEM_SETTINGS,
  type District,
  type Election,
  LanguageCode,
  type NonEnglishLanguageCode,
  type SystemSettings,
} from '@votingworks/types';
import {
  createMockUsbDrive,
  type MockUsbDrive,
} from '@votingworks/usb-drive/mocks';
import { parse as parseCsv } from 'csv-parse/sync';
import { stringify as stringifyCsv } from 'csv-stringify/sync';
import { translateAllElectionPackageStrings } from '@votingworks/backend';
import { hmpbStringsCatalog } from '@votingworks/hmpb';
import { Store } from '../store.ts';
import type { ElectionDefinitionStore } from './store.ts';
import {
  loadTranslatedStringsForBallot,
  loadTranslatedStringsForElectionPackage,
  exportTranslations,
  loadStringsAndTranslations,
  importTranslations,
  type TranslationsImportError,
} from './translations.ts';

const ELECTION_ID = 'election-1';
const { SPANISH, CHINESE_SIMPLIFIED: CHINESE } = LanguageCode;

const ELECTION_INFO: ElectionInfoUpdate = {
  electionId: ELECTION_ID,
  type: 'general',
  primaryType: null,
  date: new DateWithoutTime('2026-11-03'),
  title: 'General Election',
  state: 'State of Hamilton',
  jurisdictionName: 'Franklin County',
  seal: '<svg>seal</svg>',
  languageCodes: [LanguageCode.ENGLISH, SPANISH],
};

const DISTRICT: District = { id: 'district-1', name: 'District 1' };

interface CsvRow {
  ID: string;
  Context: string;
  English: string;
  Translation: string;
}

function setupStore(
  overrides: Partial<ElectionInfoUpdate> = {},
  systemSettings: SystemSettings = DEFAULT_SYSTEM_SETTINGS
): ElectionDefinitionStore {
  const store = Store.memoryStore(makeTemporaryDirectory()).electionDefinition;
  const electionInfo: ElectionInfoUpdate = { ...ELECTION_INFO, ...overrides };
  store.createInProgressElection(
    electionInfo,
    systemSettings,
    'VxDefaultBallot'
  );
  store
    .updateDistricts({
      electionId: electionInfo.electionId,
      newDistricts: [DISTRICT],
    })
    .unsafeUnwrap();
  return store;
}

function loadElection(store: ElectionDefinitionStore): Election {
  return assertDefined(store.getElection(ELECTION_ID)).election;
}

function setupUsbDrive(): MockUsbDrive {
  const mockUsbDrive = createMockUsbDrive();
  mockUsbDrive.insertUsbDrive({});
  mockUsbDrive.usbDrive.sync.expectRepeatedCallsWith().resolves();
  return mockUsbDrive;
}

async function exportCsv(
  store: ElectionDefinitionStore,
  usbDrive: MockUsbDrive,
  languageCode: NonEnglishLanguageCode = SPANISH
): Promise<{ filePath: string; raw: string; rows: CsvRow[] }> {
  const result = await exportTranslations(
    store,
    ELECTION_ID,
    usbDrive.usbDrive,
    languageCode,
    'translations.csv'
  );
  const filePath = assertDefined(result.unsafeUnwrap()[0]);
  const raw = readFileSync(filePath, 'utf8');
  const rows: CsvRow[] = parseCsv(raw, { bom: true, columns: true });
  return { filePath, raw, rows };
}

function writeCsv(rows: object[]): string {
  return makeTemporaryFile({
    content: stringifyCsv(rows, { header: true }),
  });
}

function withTranslations(
  rows: CsvRow[],
  translations: Record<string, string>
): CsvRow[] {
  return rows.map((row) => ({
    ...row,
    Translation: translations[row.ID] ?? row.Translation,
  }));
}

async function importCsv(
  store: ElectionDefinitionStore,
  filePath: string,
  languageCode: NonEnglishLanguageCode = SPANISH
) {
  return importTranslations(store, ELECTION_ID, filePath, languageCode);
}

function savedTranslations(
  store: ElectionDefinitionStore,
  languageCode: NonEnglishLanguageCode = SPANISH
): Map<string, string | undefined> {
  return new Map(
    store
      .getTranslations(ELECTION_ID, languageCode)
      .map((translation) => [translation.key, translation.translatedText])
  );
}

const JURISDICTION_ROW: CsvRow = {
  ID: 'jurisdictionName',
  Context: 'Jurisdiction Name',
  English: 'Franklin County',
  Translation: '',
};
const DISTRICT_ROW: CsvRow = {
  ID: 'districtName:district-1',
  Context: 'District Name',
  English: 'District 1',
  Translation: '',
};
const TITLE_ROW: CsvRow = {
  ID: 'electionTitle',
  Context: 'Election Title',
  English: 'General Election',
  Translation: '',
};
const STATE_ROW: CsvRow = {
  ID: 'stateName',
  Context: 'State Name',
  English: 'State of Hamilton',
  Translation: '',
};
const UNKNOWN_ROW: CsvRow = {
  ID: 'contestTitle:no-such-contest',
  Context: 'Contest Title',
  English: 'Mayor',
  Translation: 'Alcalde',
};

describe('loadStringsAndTranslations', () => {
  test('lists every string with its context and saved translation', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);
    (
      await importCsv(
        store,
        writeCsv(
          withTranslations(rows, {
            electionTitle: 'Elección General',
            number0: 'cero',
          })
        )
      )
    ).unsafeUnwrap();
    const strings = loadStringsAndTranslations(
      store,
      loadElection(store),
      SPANISH
    );

    expect(strings.electionStrings.slice(0, 4)).toEqual([
      {
        key: 'jurisdictionName',
        context: 'Jurisdiction Name',
        englishText: 'Franklin County',
        translatedText: undefined,
      },
      {
        key: 'districtName:district-1',
        context: 'District Name',
        englishText: 'District 1',
        translatedText: undefined,
      },
      {
        key: 'electionTitle',
        context: 'Election Title',
        englishText: 'General Election',
        translatedText: 'Elección General',
      },
      {
        key: 'stateName',
        context: 'State Name',
        englishText: 'State of Hamilton',
        translatedText: undefined,
      },
    ]);
    expect(
      strings.appStrings.find((string) => string.key === 'number0')
    ).toEqual({
      key: 'number0',
      context: 'VxSuite Interface',
      englishText: '0',
      translatedText: 'cero',
    });
  });

  test('includes candidate names only when the election transliterates them for the language', () => {
    function candidateNameStrings(
      store: ElectionDefinitionStore,
      languageCode: NonEnglishLanguageCode
    ) {
      store
        .createContest({
          electionId: ELECTION_ID,
          newContest: {
            id: 'mayor',
            type: 'candidate',
            title: 'Mayor',
            districtId: DISTRICT.id,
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
      return loadStringsAndTranslations(
        store,
        loadElection(store),
        languageCode
      ).electionStrings.filter((string) =>
        string.key.startsWith('candidateName:')
      );
    }
    const languageCodes = [LanguageCode.ENGLISH, SPANISH, CHINESE];
    const transliterate: SystemSettings = {
      ...DEFAULT_SYSTEM_SETTINGS,
      shouldTransliterateCandidateNames: true,
    };

    expect(
      candidateNameStrings(
        setupStore({ languageCodes }, transliterate),
        CHINESE
      )
    ).toEqual([
      {
        key: 'candidateName:candidate-1',
        context: 'Candidate Name: Mayor',
        englishText: 'Ada Lovelace',
        translatedText: undefined,
      },
    ]);
    expect(
      candidateNameStrings(
        setupStore({ languageCodes }, transliterate),
        SPANISH
      )
    ).toEqual([]);
    expect(
      candidateNameStrings(setupStore({ languageCodes }), CHINESE)
    ).toEqual([]);
  });
});

describe('exportTranslations', () => {
  test('writes a BOM, a header, and a row per string with its context', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();

    const { filePath, raw, rows } = await exportCsv(store, usbDrive);

    expect(basename(filePath)).toEqual('translations.csv');
    expect(raw.charCodeAt(0)).toEqual(0xfeff);
    expect(raw.slice(1).startsWith('ID,Context,English,Translation\n')).toEqual(
      true
    );
    expect(rows.slice(0, 4)).toEqual([
      JURISDICTION_ROW,
      DISTRICT_ROW,
      TITLE_ROW,
      STATE_ROW,
    ]);
    expect(rows[4]).toEqual({
      ID: 'hmpbOfficialBallot',
      Context: 'Ballot',
      English: 'Official Ballot',
      Translation: '',
    });
    expect(rows.find((row) => row.ID === 'number0')).toEqual({
      ID: 'number0',
      Context: 'VxSuite Interface',
      English: '0',
      Translation: '',
    });
    expect(rows.find((row) => row.ID === 'audioFeedbackRate75Percent')).toEqual(
      {
        ID: 'audioFeedbackRate75Percent',
        Context: 'VxSuite Interface',
        English: '75% speech rate',
        Translation: '',
      }
    );
    expect(rows.map((row) => row.ID)).not.toContain('electionDate');
  });

  test('preserves English with surrounding whitespace, quotes, commas, and newlines', async () => {
    const store = setupStore({
      title: ' General Election ',
      jurisdictionName: 'Franklin, "The Big" County\nEast',
      signatureImage: '<svg>signature</svg>',
      signatureCaption: 'Clerk',
    });
    const usbDrive = setupUsbDrive();

    const { rows, filePath } = await exportCsv(store, usbDrive);

    expect(rows[0]).toEqual({
      ...JURISDICTION_ROW,
      English: 'Franklin, "The Big" County\nEast',
    });
    expect(rows[2]).toEqual({ ...TITLE_ROW, English: ' General Election ' });
    expect((await importCsv(store, filePath)).ok()).toEqual({
      numLoaded: 0,
      warnings: [],
    });
  });
});

describe('importTranslations', () => {
  test('round trips translations through export, edit, and import', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);

    const filePath = writeCsv(
      withTranslations(rows, {
        electionTitle: 'Elección General',
        'districtName:district-1': 'Distrito 1',
        number0: 'cero',
      })
    );
    expect((await importCsv(store, filePath)).ok()).toEqual({
      numLoaded: 3,
      warnings: [],
    });

    const { rows: exportedRows } = await exportCsv(store, usbDrive);
    expect(exportedRows.slice(0, 4)).toEqual([
      JURISDICTION_ROW,
      { ...DISTRICT_ROW, Translation: 'Distrito 1' },
      { ...TITLE_ROW, Translation: 'Elección General' },
      STATE_ROW,
    ]);
    expect(
      exportedRows.find((row) => row.ID === 'number0')?.Translation
    ).toEqual('cero');

    const saved = savedTranslations(store);
    expect(saved.size).toEqual(rows.length);
    expect(saved.get('electionTitle')).toEqual('Elección General');
    expect(saved.get('stateName')).toEqual(undefined);
  });

  test('sanitizes HTML in contest description translations only', async () => {
    const store = setupStore();
    for (const id of ['measure-1', 'measure-2']) {
      store
        .createContest({
          electionId: ELECTION_ID,
          newContest: {
            id,
            type: 'yesno',
            title: id,
            districtId: DISTRICT.id,
            description: '<p>Should we?</p>',
            options: [
              { id: `${id}-yes`, label: 'Yes' },
              { id: `${id}-no`, label: 'No' },
            ],
          },
        })
        .unsafeUnwrap();
    }
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);

    const result = await importCsv(
      store,
      writeCsv(
        withTranslations(rows, {
          'contestDescription:measure-1':
            '<p onclick="alert(1)">¿<strong>Deberíamos</strong>?</p><script>alert(1)</script><a href="https://example.com">enlace</a><img src="data:image/png;base64,AAAA" alt="Seal" onerror="alert(1)">',
          'contestTitle:measure-1': 'Medida <b>1</b><script>alert(1)</script>',
          'contestDescription:measure-2':
            '<script>alert(1)</script> <script>alert(2)</script>',
        })
      )
    );

    expect(result.ok()).toEqual({ numLoaded: 2, warnings: [] });
    const saved = savedTranslations(store);
    expect(saved.get('contestDescription:measure-1')).toEqual(
      '<p>¿<strong>Deberíamos</strong>?</p><a>enlace</a><img src="data:image/png;base64,AAAA" alt="Seal" />'
    );
    expect(saved.get('contestTitle:measure-1')).toEqual(
      'Medida <b>1</b><script>alert(1)</script>'
    );
    expect(saved.get('contestDescription:measure-2')).toEqual(undefined);
  });

  test('accepts any header case, extra columns, and any column order', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);

    const filePath = writeCsv(
      rows.map((row) => ({
        translation: row.ID === 'electionTitle' ? 'Elección General' : '',
        Notes: 'ignored',
        english: row.English,
        id: row.ID,
      }))
    );

    expect((await importCsv(store, filePath)).ok()).toEqual({
      numLoaded: 1,
      warnings: [],
    });
    expect(savedTranslations(store).get('electionTitle')).toEqual(
      'Elección General'
    );
  });

  test('trims translations and stores blank ones as missing', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);

    const filePath = writeCsv(
      withTranslations(rows, {
        electionTitle: '   ',
        stateName: ' Estado de  Hamilton\n',
      })
    );
    expect((await importCsv(store, filePath)).ok()).toEqual({
      numLoaded: 1,
      warnings: [],
    });

    const saved = savedTranslations(store);
    expect(saved.get('electionTitle')).toEqual(undefined);
    expect(saved.get('stateName')).toEqual('Estado de  Hamilton');
  });

  const CONTENT_ERROR_CASES: Array<{
    name: string;
    content: string;
    error: TranslationsImportError;
  }> = [
    { name: 'a zero-byte file', content: '', error: { type: 'Empty' } },
    {
      name: 'a header-only file',
      content: 'ID,Context,English,Translation\n',
      error: { type: 'Empty' },
    },
    {
      name: 'a file with only blank rows',
      content: 'ID,Context,English,Translation\n,,,\n , , ,\n',
      error: { type: 'Empty' },
    },
    {
      name: 'a file missing one column',
      content: 'ID,Context,English\nelectionTitle,,General Election\n',
      error: { type: 'MissingColumns', columns: ['translation'] },
    },
    {
      name: 'a file missing two columns',
      content: 'ID,Context\nelectionTitle,\n',
      error: { type: 'MissingColumns', columns: ['english', 'translation'] },
    },
    {
      name: 'an unclosed quote',
      content: 'ID,Context,English,Translation\nelectionTitle,,"General,\n',
      error: {
        type: 'ParseError',
        error: expect.objectContaining({ code: 'CSV_QUOTE_NOT_CLOSED' }),
      },
    },
    {
      name: 'a short row',
      content: 'ID,Context,English,Translation\nelectionTitle,,General\n',
      error: {
        type: 'ParseError',
        error: expect.objectContaining({
          code: 'CSV_RECORD_INCONSISTENT_COLUMNS',
        }),
      },
    },
  ];

  test.each(CONTENT_ERROR_CASES)(
    'returns $error.type for $name',
    async ({ content, error }) => {
      const store = setupStore();

      const result = await importCsv(store, makeTemporaryFile({ content }));

      expect(result.err()).toEqual(error);
      expect(savedTranslations(store).size).toEqual(0);
    }
  );

  const ROW_ERROR_CASES: Array<{
    name: string;
    edit: (rows: CsvRow[]) => CsvRow[];
    error: TranslationsImportError;
  }> = [
    {
      name: 'a repeated ID',
      edit: (rows) => [...rows, assertDefined(rows[2])],
      error: { type: 'DuplicateKey', key: 'electionTitle' },
    },
    {
      name: 'a repeated unknown ID',
      edit: (rows) => [...rows, UNKNOWN_ROW, UNKNOWN_ROW],
      error: { type: 'DuplicateKey', key: 'contestTitle:no-such-contest' },
    },
    {
      name: 'a repeated ID with changed English',
      edit: (rows) => [...rows, { ...TITLE_ROW, English: 'Special Election' }],
      error: { type: 'DuplicateKey', key: 'electionTitle' },
    },
  ];

  test.each(ROW_ERROR_CASES)(
    'returns $error.type for $name and leaves saved translations untouched',
    async ({ edit, error }) => {
      const store = setupStore();
      const usbDrive = setupUsbDrive();
      const { rows } = await exportCsv(store, usbDrive);
      expect(
        (
          await importCsv(
            store,
            writeCsv(
              withTranslations(rows, { electionTitle: 'Elección General' })
            )
          )
        ).ok()
      ).toEqual({ numLoaded: 1, warnings: [] });

      const result = await importCsv(
        store,
        writeCsv(edit(withTranslations(rows, { stateName: 'Estado' })))
      );

      expect(result.err()).toEqual(error);
      const saved = savedTranslations(store);
      expect(saved.get('electionTitle')).toEqual('Elección General');
      expect(saved.get('stateName')).toEqual(undefined);
    }
  );

  test('skips rows for retired strings and changed English in an outdated file', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);

    store.updateInProgressElectionInfo({
      ...ELECTION_INFO,
      title: 'Special Election',
    });
    store
      .updateDistricts({
        electionId: ELECTION_ID,
        deletedDistrictIds: [DISTRICT.id],
      })
      .unsafeUnwrap();

    const result = await importCsv(
      store,
      writeCsv([
        ...withTranslations(rows, {
          jurisdictionName: 'Condado de Franklin',
          'districtName:district-1': 'Distrito 1',
          electionTitle: 'Elección General',
          stateName: 'Estado de Hamilton',
        }),
        UNKNOWN_ROW,
      ])
    );

    expect(result.ok()).toEqual({
      numLoaded: 2,
      warnings: [
        { type: 'InvalidKey', key: 'districtName:district-1' },
        { type: 'EnglishTextMismatch', key: 'electionTitle' },
        { type: 'InvalidKey', key: 'contestTitle:no-such-contest' },
      ],
    });
    const saved = savedTranslations(store);
    expect(saved.get('jurisdictionName')).toEqual('Condado de Franklin');
    expect(saved.get('stateName')).toEqual('Estado de Hamilton');
    expect(saved.get('electionTitle')).toEqual(undefined);
    expect(saved.has('districtName:district-1')).toEqual(false);
    expect(saved.has('contestTitle:no-such-contest')).toEqual(false);
  });

  test('keeps the saved translation for a row whose English does not match', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);
    expect(
      (
        await importCsv(
          store,
          writeCsv(
            withTranslations(rows, { electionTitle: 'Elección General' })
          )
        )
      ).ok()
    ).toEqual({ numLoaded: 1, warnings: [] });

    const result = await importCsv(
      store,
      writeCsv([
        {
          ...TITLE_ROW,
          English: 'General Election ',
          Translation: 'Elección Especial',
        },
      ])
    );

    expect(result.ok()).toEqual({
      numLoaded: 0,
      warnings: [{ type: 'EnglishTextMismatch', key: 'electionTitle' }],
    });
    expect(savedTranslations(store).get('electionTitle')).toEqual(
      'Elección General'
    );
  });

  test('updates only the rows in the file and clears blank ones', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);
    expect(
      (
        await importCsv(
          store,
          writeCsv(
            withTranslations(rows, {
              jurisdictionName: 'Condado de Franklin',
              electionTitle: 'Elección General',
              stateName: 'Estado',
            })
          )
        )
      ).ok()
    ).toEqual({ numLoaded: 3, warnings: [] });

    const result = await importCsv(
      store,
      writeCsv([TITLE_ROW, { ...STATE_ROW, Translation: 'Estado de Hamilton' }])
    );

    expect(result.ok()).toEqual({
      numLoaded: 1,
      warnings: [{ type: 'TranslationCleared', key: 'electionTitle' }],
    });
    const saved = savedTranslations(store);
    expect(saved.size).toEqual(rows.length);
    expect(saved.get('jurisdictionName')).toEqual('Condado de Franklin');
    expect(saved.get('electionTitle')).toEqual(undefined);
    expect(saved.get('stateName')).toEqual('Estado de Hamilton');
  });

  test('ignores rows whose cells are all blank', async () => {
    const store = setupStore();

    const result = await importCsv(
      store,
      makeTemporaryFile({
        content: [
          'ID,Context,English,Translation',
          ',,,',
          'electionTitle,Election Title,General Election,Elección General',
          ' , , , ',
          ',,,',
          '',
        ].join('\n'),
      })
    );

    expect(result.ok()).toEqual({ numLoaded: 1, warnings: [] });
    expect(savedTranslations(store).get('electionTitle')).toEqual(
      'Elección General'
    );
  });

  test('keeps languages independent', async () => {
    const store = setupStore({
      languageCodes: [LanguageCode.ENGLISH, SPANISH, CHINESE],
    });
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);

    expect(
      (
        await importCsv(
          store,
          writeCsv(
            withTranslations(rows, { electionTitle: 'Elección General' })
          )
        )
      ).ok()
    ).toEqual({ numLoaded: 1, warnings: [] });

    expect(savedTranslations(store, CHINESE).size).toEqual(0);
    const { rows: chineseRows } = await exportCsv(store, usbDrive, CHINESE);
    expect(chineseRows[2]).toEqual(TITLE_ROW);
  });

  test('omits saved translations whose English has changed', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);
    expect(
      (
        await importCsv(
          store,
          writeCsv(
            withTranslations(rows, {
              electionTitle: 'Elección General',
              stateName: 'Estado de Hamilton',
            })
          )
        )
      ).ok()
    ).toEqual({ numLoaded: 2, warnings: [] });

    store.updateInProgressElectionInfo({
      ...ELECTION_INFO,
      title: 'Special Election',
    });

    const { rows: exportedRows } = await exportCsv(store, usbDrive);
    expect(exportedRows[2]).toEqual({
      ...TITLE_ROW,
      English: 'Special Election',
    });
    expect(exportedRows[3]).toEqual({
      ...STATE_ROW,
      Translation: 'Estado de Hamilton',
    });
  });

  test('replaces the saved rows for a language when a string is retired', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);
    expect((await importCsv(store, writeCsv(rows))).ok()).toEqual({
      numLoaded: 0,
      warnings: [],
    });
    expect(savedTranslations(store).has('districtName:district-1')).toEqual(
      true
    );

    store
      .updateDistricts({
        electionId: ELECTION_ID,
        deletedDistrictIds: [DISTRICT.id],
      })
      .unsafeUnwrap();
    const { rows: rowsAfterDelete } = await exportCsv(store, usbDrive);
    expect(rowsAfterDelete).toHaveLength(rows.length - 1);
    expect((await importCsv(store, writeCsv(rowsAfterDelete))).ok()).toEqual({
      numLoaded: 0,
      warnings: [],
    });

    const saved = savedTranslations(store);
    expect(saved.size).toEqual(rows.length - 1);
    expect(saved.has('districtName:district-1')).toEqual(false);
  });

  test('deleting the election deletes its translations', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);
    expect((await importCsv(store, writeCsv(rows))).ok()).toEqual({
      numLoaded: 0,
      warnings: [],
    });
    expect(savedTranslations(store).size).toEqual(rows.length);

    store.deleteInProgressElection();

    expect(savedTranslations(store).size).toEqual(0);
  });
});

describe('loadTranslatedStringsForElectionPackage', () => {
  test('builds the app, ballot and election strings with the saved translations', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);
    (
      await importCsv(
        store,
        writeCsv(
          rows.map((row) => ({ ...row, Translation: `es: ${row.English}` }))
        )
      )
    ).unsafeUnwrap();

    const { appStrings, hmpbStrings, electionStrings } =
      loadTranslatedStringsForElectionPackage(
        store,
        loadElection(store)
      ).unsafeUnwrap();

    expect(appStrings[LanguageCode.ENGLISH]).toMatchObject({ number0: '0' });
    expect(appStrings[SPANISH]).toMatchObject({
      number0: 'es: 0',
      number1: 'es: 1',
    });
    expect(hmpbStrings[LanguageCode.ENGLISH]).toMatchObject({
      hmpbOfficialBallot: 'Official Ballot',
    });
    expect(hmpbStrings[SPANISH]).toMatchObject({
      hmpbOfficialBallot: 'es: Official Ballot',
      hmpbSampleBallot: 'es: Sample Ballot',
    });
    expect(electionStrings).toEqual({
      [LanguageCode.ENGLISH]: {
        ballotLanguage: { en: 'English' },
        districtName: { 'district-1': 'District 1' },
        electionDate: 'November 3, 2026',
        electionTitle: 'General Election',
        jurisdictionName: 'Franklin County',
        stateName: 'State of Hamilton',
      },
      [SPANISH]: {
        ballotLanguage: { en: 'inglés' },
        districtName: { 'district-1': 'es: District 1' },
        electionDate: '3 de noviembre de 2026',
        electionTitle: 'es: General Election',
        jurisdictionName: 'es: Franklin County',
        stateName: 'es: State of Hamilton',
      },
    });

    const election = loadElection(store);
    expect({ appStrings, hmpbStrings, electionStrings }).toEqual(
      await translateAllElectionPackageStrings(
        election,
        {
          translateText: (textArray) =>
            Promise.resolve(textArray.map((text) => `es: ${text}`)),
        },
        hmpbStringsCatalog,
        [{ languages: [LanguageCode.ENGLISH] }, { languages: [SPANISH] }]
      )
    );
  });

  test.each([
    {
      languageCode: SPANISH,
      shouldTransliterateCandidateNames: false,
      expectedCandidateNames: undefined,
    },
    {
      languageCode: CHINESE,
      shouldTransliterateCandidateNames: true,
      expectedCandidateNames: { 'candidate-1': 'translated: Ada Lovelace' },
    },
  ])(
    'matches the strings VxHub builds for an election with precincts, parties and candidates in $languageCode',
    async ({
      languageCode,
      shouldTransliterateCandidateNames,
      expectedCandidateNames,
    }) => {
      const store = setupStore(
        { languageCodes: [LanguageCode.ENGLISH, languageCode] },
        { ...DEFAULT_SYSTEM_SETTINGS, shouldTransliterateCandidateNames }
      );
      store
        .updateParties({
          electionId: ELECTION_ID,
          newParties: [
            {
              id: 'party-1',
              name: 'Federalist',
              fullName: 'Federalist Party',
              abbrev: 'F',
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
            districtIds: [DISTRICT.id],
          },
        })
        .unsafeUnwrap();
      store
        .createContest({
          electionId: ELECTION_ID,
          newContest: {
            id: 'mayor',
            type: 'candidate',
            title: 'Mayor',
            districtId: DISTRICT.id,
            seats: 1,
            allowWriteIns: true,
            candidates: [
              {
                id: 'candidate-1',
                firstName: 'Ada',
                lastName: 'Lovelace',
                name: 'Ada Lovelace',
                partyIds: ['party-1'],
              },
            ],
          },
        })
        .unsafeUnwrap();
      const usbDrive = setupUsbDrive();
      const { rows } = await exportCsv(store, usbDrive, languageCode);
      (
        await importCsv(
          store,
          writeCsv(
            rows.map((row) => ({
              ...row,
              Translation: `translated: ${row.English}`,
            }))
          ),
          languageCode
        )
      ).unsafeUnwrap();

      const strings = loadTranslatedStringsForElectionPackage(
        store,
        loadElection(store)
      ).unsafeUnwrap();

      expect(strings.electionStrings[LanguageCode.ENGLISH]).toMatchObject({
        candidateName: { 'candidate-1': 'Ada Lovelace' },
        contestTitle: { mayor: 'Mayor' },
        partyName: { 'party-1': 'Federalist' },
        precinctName: { 'precinct-1': 'Precinct 1' },
      });
      expect(strings.electionStrings[languageCode]).toMatchObject({
        contestTitle: { mayor: 'translated: Mayor' },
        partyName: { 'party-1': 'translated: Federalist' },
        precinctName: { 'precinct-1': 'translated: Precinct 1' },
      });
      expect(strings.electionStrings[languageCode]?.['candidateName']).toEqual(
        expectedCandidateNames
      );

      const election = loadElection(store);
      expect(strings).toEqual(
        await translateAllElectionPackageStrings(
          election,
          {
            translateText: (textArray) =>
              Promise.resolve(textArray.map((text) => `translated: ${text}`)),
          },
          hmpbStringsCatalog,
          [
            { languages: [LanguageCode.ENGLISH] },
            { languages: [languageCode] },
          ],
          { shouldTransliterateCandidateNames }
        )
      );
    }
  );

  test('returns an error when a translation is missing', async () => {
    const store = setupStore();
    const usbDrive = setupUsbDrive();
    const { rows } = await exportCsv(store, usbDrive);
    (
      await importCsv(
        store,
        writeCsv(
          rows
            .filter((row) => row.ID !== 'number0')
            .map((row) => ({ ...row, Translation: `es: ${row.English}` }))
        )
      )
    ).unsafeUnwrap();

    expect(
      loadTranslatedStringsForElectionPackage(store, loadElection(store))
    ).toEqual(err({ error: 'missingTranslation', languageCode: SPANISH }));
    expect(
      loadTranslatedStringsForBallot(
        store,
        loadElection(store),
        SPANISH
      ).unsafeUnwrap()[SPANISH]
    ).toMatchObject({
      electionTitle: 'es: General Election',
      hmpbOfficialBallot: 'es: Official Ballot',
    });
  });

  test.each(['electionTitle', 'hmpbOfficialBallot'])(
    'returns an error for the ballot strings too when the %s translation is missing',
    async (missingId) => {
      const store = setupStore();
      const usbDrive = setupUsbDrive();
      const { rows } = await exportCsv(store, usbDrive);
      (
        await importCsv(
          store,
          writeCsv(
            rows
              .filter((row) => row.ID !== missingId)
              .map((row) => ({ ...row, Translation: `es: ${row.English}` }))
          )
        )
      ).unsafeUnwrap();

      const missingTranslation = err({
        error: 'missingTranslation',
        languageCode: SPANISH,
      });
      expect(
        loadTranslatedStringsForElectionPackage(store, loadElection(store))
      ).toEqual(missingTranslation);
      expect(
        loadTranslatedStringsForBallot(store, loadElection(store), SPANISH)
      ).toEqual(missingTranslation);
    }
  );
});
