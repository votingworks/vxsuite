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
import { TranslationsScreen } from './translations_screen.tsx';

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
  usbDriveStatus?: UsbDriveStatus
) {
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves({ ...electionInfo, languageCodes });
  apiMock.electionDefinitionApiClient.getStateFeatures
    .expectCallWith({ electionId })
    .resolves({ BALLOT_LANGUAGE_CONFIG: true });
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectCallWith({ electionId })
    .resolves(null);
  renderInAppContext(<TranslationsScreen />, {
    apiMock,
    auth: systemAdministratorAuth,
    history: createMemoryHistory({
      initialEntries: ['/translations/election-1'],
    }),
    electionDefinition: null,
    usbDriveStatus,
  });
}

test('defaults to the first language other than English and switches between languages', async () => {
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
