import { afterEach, beforeEach, expect, test } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { createMemoryHistory } from 'history';
import { DateWithoutTime } from '@votingworks/basics';
import type { ElectionInfo } from '@votingworks/election-definition-backend';
import {
  mockSessionExpiresAt,
  mockSystemAdministratorUser,
} from '@votingworks/test-utils';
import { type DippedSmartCardAuth, LanguageCode } from '@votingworks/types';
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

function renderScreen(languageCodes: LanguageCode[]) {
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
