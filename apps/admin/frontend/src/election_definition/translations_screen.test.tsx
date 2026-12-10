import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import React from 'react';
import { userEvent } from '@testing-library/user-event';
import { createMemoryHistory } from 'history';
import type {
  ElectionPackageRenderingStatus,
  TranslatedString,
  TranslationsImportError,
  TranslationsImportResult,
} from '@votingworks/admin-backend';
import { DateWithoutTime, deferred, err, ok } from '@votingworks/basics';
import type { ElectionInfo } from '@votingworks/election-definition-backend';
import {
  hasTextAcrossElements,
  mockKiosk,
  mockSessionExpiresAt,
  mockSystemAdministratorUser,
} from '@votingworks/test-utils';
import {
  type DippedSmartCardAuth,
  LanguageCode,
  type NonEnglishLanguageCode,
} from '@votingworks/types';
import { mockUsbDriveStatus } from '@votingworks/ui';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import { screen, within } from '../../test/react_testing_library.tsx';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';
import { TranslationsScreen } from './translations_screen.tsx';
import { createQueryClient, getUsbDriveStatus } from '../api.ts';

const systemAdministratorAuth: DippedSmartCardAuth.SystemAdministratorLoggedIn =
  {
    status: 'logged_in',
    user: mockSystemAdministratorUser(),
    sessionExpiresAt: mockSessionExpiresAt(),
    programmableCard: { status: 'no_card' },
  };

const electionId = 'election-1';

const electionInfo: ElectionInfo = {
  electionId,
  type: 'general',
  primaryType: null,
  date: new DateWithoutTime('2026-11-05'),
  title: 'General Election',
  state: 'DEMO',
  jurisdictionName: 'Demo County',
  seal: '<svg>seal</svg>',
  languageCodes: [LanguageCode.ENGLISH],
};

let apiMock: ApiMock;
let kiosk: ReturnType<typeof mockKiosk>;

beforeEach(() => {
  apiMock = createApiMock();
  kiosk = mockKiosk(vi.fn);
  window.kiosk = kiosk;
});

afterEach(() => {
  window.kiosk = undefined;
  apiMock.assertComplete();
});

function UsbDriveStatusProbe(): JSX.Element {
  return <div>USB drive: {getUsbDriveStatus.useQuery().data?.status}</div>;
}

function expectGetTranslations(
  languageCode: NonEnglishLanguageCode,
  strings: TranslatedString[] = []
) {
  apiMock.electionDefinitionApiClient.getTranslations
    .expectRepeatedCallsWith({ electionId, languageCode })
    .resolves(strings);
}

function renderScreen(
  languageCodes: LanguageCode[],
  usbDriveStatus: UsbDriveStatus = mockUsbDriveStatus('no_drive'),
  electionPackage: ElectionPackageRenderingStatus | null = null
) {
  const queryClient = createQueryClient();
  apiMock.expectGetUsbDriveStatus(usbDriveStatus.status);
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves({ ...electionInfo, languageCodes });
  apiMock.electionDefinitionApiClient.getStateFeatures
    .expectCallWith({ electionId })
    .resolves({ BALLOT_LANGUAGE_CONFIG: true });
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectCallWith({ electionId })
    .resolves(electionPackage);
  renderInAppContext(
    <React.Fragment>
      <TranslationsScreen />
      <UsbDriveStatusProbe />
    </React.Fragment>,
    {
      apiMock,
      queryClient,
      auth: systemAdministratorAuth,
      history: createMemoryHistory({
        initialEntries: ['/translations/election-1'],
      }),
      electionDefinition: null,
      usbDriveStatus,
    }
  );
  return {
    async changeUsbDriveStatus(status: UsbDriveStatus['status']) {
      apiMock.expectGetUsbDriveStatus(status);
      await queryClient.invalidateQueries(getUsbDriveStatus.queryKey());
      await screen.findByText(`USB drive: ${status}`);
    },
  };
}

test('defaults to the first language other than English and switches between languages', async () => {
  expectGetTranslations(LanguageCode.CHINESE_SIMPLIFIED);
  expectGetTranslations(LanguageCode.SPANISH);
  renderScreen([
    LanguageCode.ENGLISH,
    LanguageCode.SPANISH,
    LanguageCode.CHINESE_SIMPLIFIED,
  ]);

  const select = await screen.findByLabelText('Language');
  screen.getByRole('heading', { name: 'Translations' });
  screen.getByText('Simplified Chinese');

  await userEvent.click(select);
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
    'Simplified Chinese',
    'Spanish (US)',
  ]);
  await userEvent.click(screen.getByRole('option', { name: 'Spanish (US)' }));
  screen.getByText('Spanish (US)');
  expect(screen.queryByText('Simplified Chinese')).not.toBeInTheDocument();
});

test('points to Election Info for an election with only English', async () => {
  renderScreen([LanguageCode.ENGLISH]);

  await screen.findByText(
    hasTextAcrossElements(
      'English is the only ballot language enabled. To enable other languages, go to Election Info.'
    )
  );
  expect(screen.queryByLabelText('Language')).not.toBeInTheDocument();

  expect(screen.getByRole('link', { name: 'Election Info' })).toHaveAttribute(
    'href',
    '/election-definition/election-1/info'
  );
});

test('saves a translations file for the selected language to a USB drive', async () => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date('2026-11-05T12:30:15'),
  });
  expectGetTranslations(LanguageCode.CHINESE_SIMPLIFIED);
  expectGetTranslations(LanguageCode.SPANISH);
  renderScreen(
    [
      LanguageCode.ENGLISH,
      LanguageCode.SPANISH,
      LanguageCode.CHINESE_SIMPLIFIED,
    ],
    mockUsbDriveStatus('mounted')
  );

  await userEvent.click(await screen.findByLabelText('Language'));
  await userEvent.click(screen.getByRole('option', { name: 'Spanish (US)' }));

  await userEvent.click(screen.getButton('Save Translations'));
  const filename = 'translations-es-US__2026-11-05_12-30-15.csv';
  await screen.findByText(
    hasTextAcrossElements(
      `Save the translations file as ${filename} on the inserted USB drive?`
    )
  );

  apiMock.electionDefinitionApiClient.saveTranslationsFile
    .expectCallWith({
      electionId,
      languageCode: LanguageCode.SPANISH,
      filename,
    })
    .resolves(ok([filename]));
  await userEvent.click(screen.getButton('Save'));
  await screen.findByText(
    'Translations file successfully saved to the inserted USB drive.'
  );

  await userEvent.click(screen.getButton('Close'));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

test('loads a translations file for the selected language', async () => {
  expectGetTranslations(LanguageCode.CHINESE_SIMPLIFIED);
  expectGetTranslations(LanguageCode.SPANISH);
  renderScreen(
    [
      LanguageCode.ENGLISH,
      LanguageCode.SPANISH,
      LanguageCode.CHINESE_SIMPLIFIED,
    ],
    mockUsbDriveStatus('mounted')
  );

  await userEvent.click(await screen.findByLabelText('Language'));
  await userEvent.click(screen.getByRole('option', { name: 'Spanish (US)' }));
  expect(kiosk.showOpenDialog).not.toHaveBeenCalled();

  kiosk.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
  await userEvent.click(screen.getButton('Load Translations'));
  expect(kiosk.showOpenDialog).toHaveBeenLastCalledWith({
    properties: ['openFile'],
    defaultPath: '/test-mount-point',
    filters: [{ name: '', extensions: ['csv'] }],
  });
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

  const filePath = '/media/vx/usb-drive/translations.csv';
  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: [filePath],
  });
  apiMock.electionDefinitionApiClient.loadTranslationsFile
    .expectCallWith({
      electionId,
      languageCode: LanguageCode.SPANISH,
      filePath,
    })
    .resolves(ok({ numLoaded: 1234, warnings: [] }));
  await userEvent.click(screen.getButton('Load Translations'));

  const modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', { name: 'Translations Loaded' });
  within(modal).getByText(hasTextAcrossElements('Loaded Translations1,234'));
  expect(within(modal).queryByText(/Skipped|Deleted/)).not.toBeInTheDocument();

  await userEvent.click(within(modal).getButton('Close'));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

test('lists the translations skipped when loading a translations file', async () => {
  expectGetTranslations(LanguageCode.SPANISH);
  renderScreen(
    [LanguageCode.ENGLISH, LanguageCode.SPANISH],
    mockUsbDriveStatus('mounted')
  );

  const filePath = '/media/vx/usb-drive/translations.csv';
  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: [filePath],
  });
  apiMock.electionDefinitionApiClient.loadTranslationsFile
    .expectCallWith({
      electionId,
      languageCode: LanguageCode.SPANISH,
      filePath,
    })
    .resolves(
      ok({
        numLoaded: 1,
        warnings: [
          { type: 'InvalidKey', key: 'contestTitle:no-such-contest' },
          { type: 'EnglishTextMismatch', key: 'electionTitle' },
          { type: 'InvalidKey', key: 'candidateName:no-such-candidate' },
          { type: 'TranslationCleared', key: 'stateName' },
        ],
      })
    );
  await userEvent.click(await screen.findButton('Load Translations'));

  const modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', { name: 'Translations Loaded' });
  within(modal).getByText(hasTextAcrossElements('Loaded Translations1'));
  expect(
    within(modal)
      .getAllByText(/^(Skipped|Deleted)/)
      .map((message) => message.textContent)
  ).toEqual([
    'Skipped 2 translations where the ID was not found. They may have been removed from the election definition.',
    'Skipped 1 translation where the English text is outdated. Save a new copy of the translations file to get the latest English text.',
    'Deleted 1 translation where the translation in the file was blank.',
  ]);
  within(modal).getByText(
    'contestTitle:no-such-contest, candidateName:no-such-candidate'
  );
  within(modal).getByText('electionTitle');
  within(modal).getByText('stateName');
});

test('shows why a translations file could not be loaded', async () => {
  expectGetTranslations(LanguageCode.SPANISH);
  renderScreen(
    [LanguageCode.ENGLISH, LanguageCode.SPANISH],
    mockUsbDriveStatus('mounted')
  );
  const filePath = '/media/vx/usb-drive/translations.csv';

  const errors: Array<[TranslationsImportError, string]> = [
    [{ type: 'file-not-on-usb-drive' }, 'The file must be on the USB drive.'],
    [
      { type: 'OpenFileError', error: new Error('ENOENT') },
      'The file could not be read.',
    ],
    [{ type: 'NotRegularFile' }, 'The file could not be read.'],
    [
      { type: 'ReadFileError', error: new Error('EIO') },
      'The file could not be read.',
    ],
    [
      { type: 'FileExceedsMaxSize', maxSize: 10_000_000 },
      'The file is too large.',
    ],
    [
      {
        type: 'ParseError',
        error: new Error('bad quote') as Extract<
          TranslationsImportError,
          { type: 'ParseError' }
        >['error'],
      },
      'The file is not a valid CSV file.',
    ],
    [{ type: 'Empty' }, 'The file has no entries.'],
    [
      { type: 'MissingColumns', columns: ['english', 'translation'] },
      'The file is missing required columns: english, translation',
    ],
    [
      { type: 'DuplicateKey', key: 'electionTitle' },
      'The file has more than one row with the ID: electionTitle',
    ],
  ];
  for (const [error, message] of errors) {
    kiosk.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [filePath],
    });
    apiMock.electionDefinitionApiClient.loadTranslationsFile
      .expectCallWith({
        electionId,
        languageCode: LanguageCode.SPANISH,
        filePath,
      })
      .resolves(err(error));
    await userEvent.click(await screen.findButton('Load Translations'));

    const modal = await screen.findByRole('alertdialog');
    within(modal).getByRole('heading', { name: 'Failed to Load Translations' });
    within(modal).getByText(hasTextAcrossElements(message));
    await userEvent.click(within(modal).getButton('Close'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  }
});

test('says so when a translations file has no translations to load', async () => {
  expectGetTranslations(LanguageCode.SPANISH);
  renderScreen(
    [LanguageCode.ENGLISH, LanguageCode.SPANISH],
    mockUsbDriveStatus('mounted')
  );

  const filePath = '/media/vx/usb-drive/translations.csv';
  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: [filePath],
  });
  apiMock.electionDefinitionApiClient.loadTranslationsFile
    .expectCallWith({
      electionId,
      languageCode: LanguageCode.SPANISH,
      filePath,
    })
    .resolves(
      ok({
        numLoaded: 0,
        warnings: [{ type: 'InvalidKey', key: 'contestTitle:no-such-contest' }],
      })
    );
  await userEvent.click(await screen.findButton('Load Translations'));

  const modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', { name: 'No Translations Loaded' });
  expect(
    within(modal).queryByText('Loaded Translations')
  ).not.toBeInTheDocument();
  within(modal).getByText(
    'Skipped 1 translation where the ID was not found. They may have been removed from the election definition.'
  );
});

test('shows a loading modal while a file is loading', async () => {
  expectGetTranslations(LanguageCode.SPANISH);
  renderScreen(
    [LanguageCode.ENGLISH, LanguageCode.SPANISH],
    mockUsbDriveStatus('mounted')
  );

  const filePath = '/media/vx/usb-drive/translations.csv';
  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: [filePath],
  });
  const loading = deferred<TranslationsImportResult>();
  apiMock.electionDefinitionApiClient.loadTranslationsFile
    .expectCallWith({
      electionId,
      languageCode: LanguageCode.SPANISH,
      filePath,
    })
    .returns(loading.promise);
  await userEvent.click(await screen.findButton('Load Translations'));
  const loadingModal = await screen.findByRole('alertdialog');
  within(loadingModal).getByText('Loading translations');
  expect(within(loadingModal).queryByRole('button')).not.toBeInTheDocument();

  loading.resolve(ok({ numLoaded: 1, warnings: [] }));
  await screen.findByRole('heading', { name: 'Translations Loaded' });
  expect(screen.queryByText('Loading translations')).not.toBeInTheDocument();
});

test('allows saving but not loading translations once the election is finalized', async () => {
  expectGetTranslations(LanguageCode.SPANISH);
  renderScreen(
    [LanguageCode.ENGLISH, LanguageCode.SPANISH],
    mockUsbDriveStatus('mounted'),
    { status: 'building' }
  );

  expect(await screen.findButton('Load Translations')).toBeDisabled();
  expect(screen.getButton('Save Translations')).toBeEnabled();
});

test('allows loading translations after finalizing fails', async () => {
  expectGetTranslations(LanguageCode.SPANISH);
  renderScreen(
    [LanguageCode.ENGLISH, LanguageCode.SPANISH],
    mockUsbDriveStatus('mounted'),
    { status: 'failed', error: 'Something went wrong' }
  );

  expect(await screen.findButton('Load Translations')).toBeEnabled();
});

test('opens the file picker once a USB drive is inserted', async () => {
  expectGetTranslations(LanguageCode.SPANISH);
  const { changeUsbDriveStatus } = renderScreen([
    LanguageCode.ENGLISH,
    LanguageCode.SPANISH,
  ]);

  await userEvent.click(await screen.findButton('Load Translations'));
  await screen.findByRole('heading', { name: 'No USB Drive Detected' });
  screen.getByText('Insert a USB drive to load a translations file.');
  expect(kiosk.showOpenDialog).not.toHaveBeenCalled();

  await changeUsbDriveStatus('ejected');
  screen.getByRole('heading', { name: 'No USB Drive Detected' });

  const filePath = '/media/vx/usb-drive/translations.csv';
  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: [filePath],
  });
  apiMock.electionDefinitionApiClient.loadTranslationsFile
    .expectCallWith({
      electionId,
      languageCode: LanguageCode.SPANISH,
      filePath,
    })
    .resolves(ok({ numLoaded: 3, warnings: [] }));
  await changeUsbDriveStatus('mounted');

  await screen.findByText(hasTextAcrossElements('Loaded Translations3'));
  expect(
    screen.queryByRole('heading', { name: 'No USB Drive Detected' })
  ).not.toBeInTheDocument();
  expect(kiosk.showOpenDialog).toHaveBeenCalledTimes(1);
  expect(kiosk.showOpenDialog).toHaveBeenLastCalledWith({
    properties: ['openFile'],
    defaultPath: '/test-mount-point',
    filters: [{ name: '', extensions: ['csv'] }],
  });
});

test('does not open the file picker for a USB drive inserted after cancelling', async () => {
  expectGetTranslations(LanguageCode.SPANISH);
  const { changeUsbDriveStatus } = renderScreen([
    LanguageCode.ENGLISH,
    LanguageCode.SPANISH,
  ]);

  await userEvent.click(await screen.findButton('Load Translations'));
  await userEvent.click(await screen.findButton('Cancel'));
  await changeUsbDriveStatus('mounted');

  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(kiosk.showOpenDialog).not.toHaveBeenCalled();
});

const electionTitle: TranslatedString = {
  key: 'electionTitle',
  context: 'Election Title',
  englishText: 'General Election',
  translatedText: 'Elección General',
};
const mayorTitle: TranslatedString = {
  key: 'contestTitle:mayor',
  context: 'Contest Title',
  englishText: 'Mayor',
};
const measureDescription: TranslatedString = {
  key: 'contestDescription:measure-1',
  context: 'Contest Description',
  englishText:
    '<p>Shall the <strong>city</strong> build a park?</p><script>alert(1)</script>',
  translatedText:
    '<p>¿Debe la <strong>ciudad</strong> construir un parque?</p>',
};

function getStringOptions(): HTMLElement[] {
  return within(
    screen.getByRole('listbox', { name: 'Strings' })
  ).queryAllByRole('option');
}

function getStringOptionTexts(): Array<string | null> {
  return getStringOptions().map((option) => option.textContent);
}

test('lists the strings for a language and shows the selected string', async () => {
  expectGetTranslations(LanguageCode.SPANISH, [
    electionTitle,
    mayorTitle,
    measureDescription,
  ]);
  renderScreen([LanguageCode.ENGLISH, LanguageCode.SPANISH]);

  await screen.findByText('2/3 loaded');
  expect(getStringOptionTexts()).toEqual([
    'Election TitleGeneral Election',
    'Contest TitleMayor',
    'Contest DescriptionShall the city build a park?',
  ]);
  const [electionTitleOption, mayorOption, measureOption] = getStringOptions();
  expect(
    within(electionTitleOption!).queryByRole('img', { hidden: true })
  ).not.toBeInTheDocument();
  within(mayorOption!).getByRole('img', { hidden: true });
  expect(
    within(measureOption!).queryByRole('img', { hidden: true })
  ).not.toBeInTheDocument();

  expect(electionTitleOption).toHaveAttribute('aria-selected', 'true');
  expect(mayorOption).toHaveAttribute('aria-selected', 'false');
  screen.getByRole('heading', { name: 'Election Title' });
  screen.getByText('electionTitle');
  screen.getByText(hasTextAcrossElements('EnglishGeneral Election'));
  screen.getByText(hasTextAcrossElements('TranslationElección General'));
  expect(screen.getByText('Elección General')).toHaveAttribute(
    'lang',
    LanguageCode.SPANISH
  );
  expect(screen.queryByText('Translation missing')).not.toBeInTheDocument();

  await userEvent.click(mayorOption!);
  expect(electionTitleOption).toHaveAttribute('aria-selected', 'false');
  expect(mayorOption).toHaveAttribute('aria-selected', 'true');
  screen.getByRole('heading', { name: 'Contest Title' });
  screen.getByText('contestTitle:mayor');
  screen.getByText(hasTextAcrossElements('EnglishMayor'));
  screen.getByText(hasTextAcrossElements('Translation-'));
  screen.getByText('Translation missing');

  await userEvent.click(measureOption!);
  screen.getByRole('heading', { name: 'Contest Description' });
  screen.getByText('contestDescription:measure-1');
  screen.getByText(
    hasTextAcrossElements('EnglishShall the city build a park?')
  );
  screen.getByText(
    hasTextAcrossElements('Translation¿Debe la ciudad construir un parque?')
  );
  expect(screen.getByText('city').tagName).toEqual('STRONG');
  expect(screen.getByText('ciudad').tagName).toEqual('STRONG');
  expect(screen.getByText('ciudad').closest('[lang]')).toHaveAttribute(
    'lang',
    LanguageCode.SPANISH
  );
  expect(screen.getByText('city').closest('[lang]')).toBeNull();
  expect(screen.queryByText('alert(1)')).not.toBeInTheDocument();
});

test('shows text other than contest descriptions without interpreting HTML', async () => {
  expectGetTranslations(LanguageCode.SPANISH, [
    {
      key: 'contestTitle:mayor',
      context: 'Contest Title',
      englishText: 'Mayor <em>at large</em>',
      translatedText: 'Alcalde <em>general</em>',
    },
  ]);
  renderScreen([LanguageCode.ENGLISH, LanguageCode.SPANISH]);

  await screen.findByText('1/1 loaded');
  expect(getStringOptionTexts()).toEqual([
    'Contest TitleMayor <em>at large</em>',
  ]);
  screen.getByText(hasTextAcrossElements('EnglishMayor <em>at large</em>'));
  screen.getByText(
    hasTextAcrossElements('TranslationAlcalde <em>general</em>')
  );
});

test('does not flag each string when no translations are loaded', async () => {
  expectGetTranslations(LanguageCode.SPANISH, [
    { ...electionTitle, translatedText: undefined },
    mayorTitle,
  ]);
  renderScreen([LanguageCode.ENGLISH, LanguageCode.SPANISH]);

  await screen.findByText('No translations loaded');
  expect(getStringOptionTexts()).toEqual([
    'Election TitleGeneral Election',
    'Contest TitleMayor',
  ]);
  expect(
    within(screen.getByRole('listbox', { name: 'Strings' })).queryByRole(
      'img',
      { hidden: true }
    )
  ).not.toBeInTheDocument();
  screen.getByText(hasTextAcrossElements('Translation-'));
  expect(screen.queryByText('Translation missing')).not.toBeInTheDocument();
});

test('searches strings by ID, context, English text, and translation', async () => {
  expectGetTranslations(LanguageCode.SPANISH, [
    electionTitle,
    mayorTitle,
    measureDescription,
  ]);
  renderScreen([LanguageCode.ENGLISH, LanguageCode.SPANISH]);

  const search = await screen.findByRole('textbox', {
    name: 'Search strings',
  });

  expect(screen.queryButton('Clear')).not.toBeInTheDocument();
  await userEvent.type(search, ' MAYOR ');
  expect(getStringOptionTexts()).toEqual(['Contest TitleMayor']);
  await userEvent.click(screen.getByRole('option', { name: /Mayor/ }));
  screen.getByRole('heading', { name: 'Contest Title' });

  await userEvent.clear(search);
  await userEvent.type(search, 'measure-1');
  expect(getStringOptionTexts()).toEqual([
    'Contest DescriptionShall the city build a park?',
  ]);

  await userEvent.clear(search);
  await userEvent.type(search, 'contest t');
  expect(getStringOptionTexts()).toEqual(['Contest TitleMayor']);

  await userEvent.clear(search);
  await userEvent.type(search, 'elección');
  expect(getStringOptionTexts()).toEqual(['Election TitleGeneral Election']);

  await userEvent.clear(search);
  await userEvent.type(search, 'la ciudad');
  expect(getStringOptionTexts()).toEqual([
    'Contest DescriptionShall the city build a park?',
  ]);

  await userEvent.clear(search);
  await userEvent.type(search, 'the city');
  expect(getStringOptionTexts()).toEqual([
    'Contest DescriptionShall the city build a park?',
  ]);

  expect(screen.queryByText('No matches')).not.toBeInTheDocument();
  await userEvent.clear(search);
  await userEvent.type(search, 'strong');
  expect(getStringOptionTexts()).toEqual([]);
  screen.getByText('No matches');
  screen.getByText('2/3 loaded');
  screen.getByRole('heading', { name: 'Contest Title' });

  await userEvent.click(screen.getButton('Clear'));
  expect(search).toHaveValue('');
  expect(search).toHaveFocus();
  expect(screen.queryButton('Clear')).not.toBeInTheDocument();
  expect(getStringOptionTexts()).toEqual([
    'Election TitleGeneral Election',
    'Contest TitleMayor',
    'Contest DescriptionShall the city build a park?',
  ]);
});

test('shows each language its own strings', async () => {
  expectGetTranslations(LanguageCode.CHINESE_SIMPLIFIED, [
    { ...electionTitle, translatedText: '大选' },
    { ...mayorTitle, translatedText: '市长' },
  ]);
  expectGetTranslations(LanguageCode.SPANISH, [electionTitle, mayorTitle]);
  renderScreen([
    LanguageCode.ENGLISH,
    LanguageCode.SPANISH,
    LanguageCode.CHINESE_SIMPLIFIED,
  ]);

  await screen.findByText('2/2 loaded');
  await userEvent.click(screen.getByRole('option', { name: /Mayor/ }));
  screen.getByText(hasTextAcrossElements('Translation市长'));
  await userEvent.type(
    screen.getByRole('textbox', { name: 'Search strings' }),
    'mayor'
  );
  expect(getStringOptionTexts()).toEqual(['Contest TitleMayor']);

  await userEvent.click(screen.getByLabelText('Language'));
  await userEvent.click(screen.getByRole('option', { name: 'Spanish (US)' }));

  await screen.findByText('1/2 loaded');
  expect(getStringOptionTexts()).toEqual([
    'Election TitleGeneral Election',
    'Contest TitleMayor',
  ]);
  expect(screen.getByRole('textbox', { name: 'Search strings' })).toHaveValue(
    ''
  );
  screen.getByText(hasTextAcrossElements('TranslationElección General'));
});

test('shows the loaded translations after loading a translations file', async () => {
  apiMock.electionDefinitionApiClient.getTranslations
    .expectCallWith({ electionId, languageCode: LanguageCode.SPANISH })
    .resolves([electionTitle, mayorTitle]);
  renderScreen(
    [LanguageCode.ENGLISH, LanguageCode.SPANISH],
    mockUsbDriveStatus('mounted')
  );
  await screen.findByText('1/2 loaded');

  const filePath = '/media/vx/usb-drive/translations.csv';
  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: [filePath],
  });
  apiMock.electionDefinitionApiClient.loadTranslationsFile
    .expectCallWith({
      electionId,
      languageCode: LanguageCode.SPANISH,
      filePath,
    })
    .resolves(ok({ numLoaded: 1, warnings: [] }));
  apiMock.electionDefinitionApiClient.getTranslations
    .expectCallWith({ electionId, languageCode: LanguageCode.SPANISH })
    .resolves([electionTitle, { ...mayorTitle, translatedText: 'Alcalde' }]);
  await userEvent.click(screen.getButton('Load Translations'));

  await screen.findByText('2/2 loaded');
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getButton('Close')
  );
  await userEvent.click(screen.getByRole('option', { name: /Mayor/ }));
  screen.getByText(hasTextAcrossElements('TranslationAlcalde'));
});
