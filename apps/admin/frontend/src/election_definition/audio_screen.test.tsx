import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import React from 'react';
import { userEvent } from '@testing-library/user-event';
import { createMemoryHistory } from 'history';
import type {
  AudioImportError,
  AudioImportResult,
  ElectionPackageRenderingStatus,
} from '@votingworks/admin-backend';
import { DateWithoutTime, deferred, err, ok } from '@votingworks/basics';
import type { ElectionInfo } from '@votingworks/election-definition-backend';
import {
  hasTextAcrossElements,
  mockKiosk,
  mockSessionExpiresAt,
  mockSystemAdministratorUser,
} from '@votingworks/test-utils';
import { type DippedSmartCardAuth, LanguageCode } from '@votingworks/types';
import { mockUsbDriveStatus } from '@votingworks/ui';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import { screen, within } from '../../test/react_testing_library.tsx';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';
import { AudioScreen } from './audio_screen.tsx';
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
    .resolves({ AUDIO_ENABLED: true });
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectCallWith({ electionId })
    .resolves(electionPackage);
  renderInAppContext(
    <React.Fragment>
      <AudioScreen />
      <UsbDriveStatusProbe />
    </React.Fragment>,
    {
      apiMock,
      queryClient,
      auth: systemAdministratorAuth,
      history: createMemoryHistory({ initialEntries: ['/audio/election-1'] }),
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

test('defaults to English and switches between languages', async () => {
  renderScreen([
    LanguageCode.SPANISH,
    LanguageCode.ENGLISH,
    LanguageCode.CHINESE_SIMPLIFIED,
  ]);

  const select = await screen.findByLabelText('Language');
  screen.getByRole('heading', { name: 'Audio' });
  screen.getByText('English');

  await userEvent.click(select);
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
    'English',
    'Simplified Chinese',
    'Spanish (US)',
  ]);
  await userEvent.click(screen.getByRole('option', { name: 'Spanish (US)' }));
  screen.getByText('Spanish (US)');
  expect(screen.queryByText('English')).not.toBeInTheDocument();
});

test('offers English for an election with only English', async () => {
  renderScreen([LanguageCode.ENGLISH]);

  await userEvent.click(await screen.findByLabelText('Language'));
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
    'English',
  ]);
});

test('offers only the languages of an election without English', async () => {
  renderScreen([LanguageCode.SPANISH, LanguageCode.CHINESE_SIMPLIFIED]);

  const select = await screen.findByLabelText('Language');
  screen.getByText('Simplified Chinese');

  await userEvent.click(select);
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
    'Simplified Chinese',
    'Spanish (US)',
  ]);
});

test('saves audio files for the selected language to a USB drive', async () => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date('2026-11-05T12:30:15'),
  });
  renderScreen(
    [LanguageCode.ENGLISH, LanguageCode.SPANISH],
    mockUsbDriveStatus('mounted')
  );

  await userEvent.click(await screen.findByLabelText('Language'));
  await userEvent.click(screen.getByRole('option', { name: 'Spanish (US)' }));

  await userEvent.click(screen.getButton('Save Audio Files'));
  const filename = 'audio-es-US__2026-11-05_12-30-15.zip';
  await screen.findByText(
    hasTextAcrossElements(
      `Save the audio files as ${filename} on the inserted USB drive?`
    )
  );

  apiMock.electionDefinitionApiClient.saveAudioFiles
    .expectCallWith({
      electionId,
      languageCode: LanguageCode.SPANISH,
      filename,
    })
    .resolves(ok([filename]));
  await userEvent.click(screen.getButton('Save'));
  await screen.findByText(
    'Audio files successfully saved to the inserted USB drive.'
  );

  await userEvent.click(screen.getButton('Close'));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

const filePath = '/media/vx/usb-drive/audio.zip';

function expectLoadAudioFiles(languageCode: LanguageCode) {
  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: [filePath],
  });
  return apiMock.electionDefinitionApiClient.loadAudioFiles.expectCallWith({
    electionId,
    languageCode,
    filePath,
  });
}

test('loads audio files for the selected language', async () => {
  renderScreen(
    [LanguageCode.ENGLISH, LanguageCode.SPANISH],
    mockUsbDriveStatus('mounted')
  );

  await userEvent.click(await screen.findByLabelText('Language'));
  await userEvent.click(screen.getByRole('option', { name: 'Spanish (US)' }));

  kiosk.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
  await userEvent.click(screen.getButton('Load Audio Files'));
  expect(kiosk.showOpenDialog).toHaveBeenLastCalledWith({
    properties: ['openFile'],
    defaultPath: '/test-mount-point',
    filters: [{ name: '', extensions: ['zip'] }],
  });
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

  expectLoadAudioFiles(LanguageCode.SPANISH).resolves(
    ok({ numLoaded: 1234, numRemoved: 0 })
  );
  await userEvent.click(screen.getButton('Load Audio Files'));

  const modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', { name: 'Audio Files Loaded' });
  within(modal).getByText(hasTextAcrossElements('Loaded Audio Files1,234'));
  expect(within(modal).queryByText(/Removed/)).not.toBeInTheDocument();

  await userEvent.click(within(modal).getButton('Close'));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

test('says so when a file has no audio files to load', async () => {
  renderScreen([LanguageCode.ENGLISH], mockUsbDriveStatus('mounted'));

  expectLoadAudioFiles(LanguageCode.ENGLISH).resolves(
    ok({ numLoaded: 0, numRemoved: 0 })
  );
  await userEvent.click(await screen.findButton('Load Audio Files'));

  const modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', { name: 'No Audio Files Loaded' });
  expect(
    within(modal).queryByText('Loaded Audio Files')
  ).not.toBeInTheDocument();
});

test('says how many existing audio files a load removed', async () => {
  renderScreen([LanguageCode.ENGLISH], mockUsbDriveStatus('mounted'));

  expectLoadAudioFiles(LanguageCode.ENGLISH).resolves(
    ok({ numLoaded: 2, numRemoved: 1234 })
  );
  await userEvent.click(await screen.findButton('Load Audio Files'));

  const modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', { name: 'Audio Files Loaded' });
  within(modal).getByText(hasTextAcrossElements('Loaded Audio Files2'));
  within(modal).getByText(
    'Removed 1,234 existing audio files not included in this ZIP file.'
  );
  await userEvent.click(within(modal).getButton('Close'));

  expectLoadAudioFiles(LanguageCode.ENGLISH).resolves(
    ok({ numLoaded: 0, numRemoved: 1 })
  );
  await userEvent.click(screen.getButton('Load Audio Files'));

  const emptyModal = await screen.findByRole('alertdialog');
  within(emptyModal).getByRole('heading', { name: 'No Audio Files Loaded' });
  within(emptyModal).getByText(
    'Removed 1 existing audio file not included in this ZIP file.'
  );
});

test('shows why audio files could not be loaded', async () => {
  renderScreen([LanguageCode.ENGLISH], mockUsbDriveStatus('mounted'));

  const errors: Array<[AudioImportError, string]> = [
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
      { type: 'FileExceedsMaxSize', maxSize: 500_000_000 },
      'The file is too large.',
    ],
    [{ type: 'InvalidZip' }, 'The file is not a valid zip file.'],
    [{ type: 'MissingManifest' }, 'The file does not contain manifest.csv.'],
    [
      {
        type: 'ManifestParseError',
        error: new Error('bad quote') as Extract<
          AudioImportError,
          { type: 'ManifestParseError' }
        >['error'],
      },
      'The manifest is not a valid CSV file.',
    ],
    [{ type: 'ManifestEmpty' }, 'The manifest has no entries.'],
    [
      { type: 'ManifestMissingColumns', columns: ['ID', 'Text'] },
      'The manifest is missing required columns: ID, Text',
    ],
  ];
  for (const [error, message] of errors) {
    expectLoadAudioFiles(LanguageCode.ENGLISH).resolves(err(error));
    await userEvent.click(await screen.findButton('Load Audio Files'));

    const modal = await screen.findByRole('alertdialog');
    within(modal).getByRole('heading', { name: 'Failed to Load Audio Files' });
    within(modal).getByText(hasTextAcrossElements(message));
    await userEvent.click(within(modal).getButton('Close'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  }
});

test('lists every invalid entry grouped by reason', async () => {
  renderScreen([LanguageCode.ENGLISH], mockUsbDriveStatus('mounted'));

  expectLoadAudioFiles(LanguageCode.ENGLISH).resolves(
    err({
      type: 'InvalidEntries',
      entries: [
        { key: 'contestTitle:mayor', reason: 'TextMismatch' },
        { key: 'electionTitle', reason: 'DuplicateKey' },
        { key: 'contestTitle:removed', reason: 'InvalidKey' },
        { fileName: 'number1.mp3', reason: 'InvalidAudioFile' },
        { fileName: 'extra.mp3', reason: 'UnmatchedAudioFile' },
        { key: 'contestTitle:council', reason: 'TextMismatch' },
        { fileName: 'notes.txt', reason: 'UnmatchedAudioFile' },
        { key: 'electionTitle', reason: 'DuplicateKey' },
        { key: 'contestTitle:removed', reason: 'InvalidKey' },
      ],
    })
  );
  await userEvent.click(await screen.findButton('Load Audio Files'));

  const modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', { name: 'Failed to Load Audio Files' });
  const groups: Array<[message: string, entries: string]> = [
    [
      'The Text column in the manifest is outdated for some rows. Save a new copy of the audio files to get the latest text.',
      'contestTitle:mayor, contestTitle:council',
    ],
    [
      'The manifest has more than one row with the same IDs. Remove the duplicate rows.',
      'electionTitle',
    ],
    [
      'The following IDs in the manifest were not found in the election definition. They may have been removed. Save a new copy of the audio files to get the latest set of IDs.',
      'contestTitle:removed',
    ],
    ['The following audio files are not valid MP3 files.', 'number1.mp3'],
    [
      'There are extra files that are not listed in the manifest. Remove them and try again.',
      'extra.mp3, notes.txt',
    ],
  ];
  for (const [message, entries] of groups) {
    expect(within(modal).getByText(message).parentElement?.textContent).toEqual(
      `${message}${entries}`
    );
  }
});

test('shows a loading modal while audio files are loading', async () => {
  renderScreen([LanguageCode.ENGLISH], mockUsbDriveStatus('mounted'));

  const loading = deferred<AudioImportResult>();
  expectLoadAudioFiles(LanguageCode.ENGLISH).returns(loading.promise);
  await userEvent.click(await screen.findButton('Load Audio Files'));
  const loadingModal = await screen.findByRole('alertdialog');
  within(loadingModal).getByText('Loading audio files');
  expect(within(loadingModal).queryByRole('button')).not.toBeInTheDocument();

  loading.resolve(ok({ numLoaded: 1, numRemoved: 0 }));
  await screen.findByRole('heading', { name: 'Audio Files Loaded' });
  expect(screen.queryByText('Loading audio files')).not.toBeInTheDocument();
});

test('allows saving but not loading audio files once the election is finalized', async () => {
  renderScreen([LanguageCode.ENGLISH], mockUsbDriveStatus('mounted'), {
    status: 'building',
  });

  expect(await screen.findButton('Load Audio Files')).toBeDisabled();
  expect(screen.getButton('Save Audio Files')).toBeEnabled();
});

test('allows loading audio files after finalizing fails', async () => {
  renderScreen([LanguageCode.ENGLISH], mockUsbDriveStatus('mounted'), {
    status: 'failed',
    error: 'Something went wrong',
  });

  expect(await screen.findButton('Load Audio Files')).toBeEnabled();
});

test('opens the file picker once a USB drive is inserted', async () => {
  const { changeUsbDriveStatus } = renderScreen([LanguageCode.ENGLISH]);

  await userEvent.click(await screen.findButton('Load Audio Files'));
  await screen.findByRole('heading', { name: 'No USB Drive Detected' });
  screen.getByText('Insert a USB drive to load audio files.');
  expect(kiosk.showOpenDialog).not.toHaveBeenCalled();

  await changeUsbDriveStatus('ejected');
  screen.getByRole('heading', { name: 'No USB Drive Detected' });

  expectLoadAudioFiles(LanguageCode.ENGLISH).resolves(
    ok({ numLoaded: 3, numRemoved: 0 })
  );
  await changeUsbDriveStatus('mounted');

  await screen.findByText(hasTextAcrossElements('Loaded Audio Files3'));
  expect(
    screen.queryByRole('heading', { name: 'No USB Drive Detected' })
  ).not.toBeInTheDocument();
  expect(kiosk.showOpenDialog).toHaveBeenCalledTimes(1);
  expect(kiosk.showOpenDialog).toHaveBeenLastCalledWith({
    properties: ['openFile'],
    defaultPath: '/test-mount-point',
    filters: [{ name: '', extensions: ['zip'] }],
  });
});

test('does not open the file picker for a USB drive inserted after cancelling', async () => {
  const { changeUsbDriveStatus } = renderScreen([LanguageCode.ENGLISH]);

  await userEvent.click(await screen.findButton('Load Audio Files'));
  await userEvent.click(await screen.findButton('Cancel'));
  await changeUsbDriveStatus('mounted');

  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(kiosk.showOpenDialog).not.toHaveBeenCalled();
});
