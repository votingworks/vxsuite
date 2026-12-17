import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { createMemoryHistory } from 'history';
import { DateWithoutTime, ok } from '@votingworks/basics';
import type { ElectionInfo } from '@votingworks/election-definition-backend';
import {
  hasTextAcrossElements,
  mockSessionExpiresAt,
  mockSystemAdministratorUser,
} from '@votingworks/test-utils';
import { type DippedSmartCardAuth, LanguageCode } from '@votingworks/types';
import { mockUsbDriveStatus } from '@votingworks/ui';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import { screen } from '../../test/react_testing_library.tsx';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';
import { AudioScreen } from './audio_screen.tsx';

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

beforeEach(() => {
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
});

function renderScreen(
  languageCodes: LanguageCode[],
  usbDriveStatus: UsbDriveStatus = mockUsbDriveStatus('no_drive')
) {
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves({ ...electionInfo, languageCodes });
  apiMock.electionDefinitionApiClient.getStateFeatures
    .expectCallWith({ electionId })
    .resolves({ AUDIO_ENABLED: true });
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectCallWith({ electionId })
    .resolves(null);
  renderInAppContext(<AudioScreen />, {
    apiMock,
    auth: systemAdministratorAuth,
    history: createMemoryHistory({ initialEntries: ['/audio/election-1'] }),
    electionDefinition: null,
    usbDriveStatus,
  });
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
