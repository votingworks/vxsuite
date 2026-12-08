import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import {
  mockSystemAdministratorUser,
  mockSessionExpiresAt,
  mockElectionManagerUser,
} from '@votingworks/test-utils';
import {
  constructElectionKey,
  type DippedSmartCardAuth,
} from '@votingworks/types';
import { userEvent } from '@testing-library/user-event';
import { createMemoryHistory } from 'history';
import { BooleanEnvironmentVariableName } from '@votingworks/utils';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import { screen, waitFor, within } from '../../test/react_testing_library.tsx';
import { ElectionScreen } from './election_screen.tsx';

const featureFlagMock = vi.hoisted(() => {
  // eslint-disable-next-line global-require
  const { getFeatureFlagMock } = require('@votingworks/utils');
  return getFeatureFlagMock();
});
vi.mock('@votingworks/utils', async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

const electionDefinition = readElectionGeneralDefinition();
const { election } = electionDefinition;

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date('2022-06-22T00:00:00'),
  });
  apiMock = createApiMock();
});

afterEach(() => {
  vi.useRealTimers();
  apiMock.assertComplete();
  featureFlagMock.resetFeatureFlags();
});

describe('as System Admin', () => {
  const auth: DippedSmartCardAuth.SystemAdministratorLoggedIn = {
    status: 'logged_in',
    user: mockSystemAdministratorUser(),
    sessionExpiresAt: mockSessionExpiresAt(),
    programmableCard: { status: 'no_card' },
  };

  test('the election card opens the loaded election definition', async () => {
    apiMock.electionDefinitionApiClient.getCurrentInProgressElection
      .expectCallWith()
      .resolves({
        electionId: 'design-election',
        type: 'general',
        primaryType: null,
        date: election.date,
        title: election.title,
        state: election.state,
        jurisdictionName: election.jurisdiction.name,
        seal: election.seal,
        languageCodes: [],
      });
    const history = createMemoryHistory({ initialEntries: ['/election'] });
    renderInAppContext(<ElectionScreen />, {
      apiMock,
      auth,
      electionDefinition,
      history,
      isElectionDefinitionEnabled: true,
    });

    screen.getButton('Save Configuration Package');
    screen.getButton('Unconfigure Machine');
    const card = await screen.findByRole('link', {
      name: new RegExp(election.title),
    });
    within(card).getByText('View');
    await userEvent.click(card);
    expect(history.location.pathname).toEqual(
      '/election-definition/design-election/info'
    );
  });

  test('the election card is not a link when VxAdmin was configured from a USB drive', async () => {
    apiMock.electionDefinitionApiClient.getCurrentInProgressElection
      .expectCallWith()
      .resolves(null);
    renderInAppContext(<ElectionScreen />, {
      apiMock,
      auth,
      electionDefinition,
      isElectionDefinitionEnabled: true,
    });

    await screen.findButton('Unconfigure Machine');
    await waitFor(() => apiMock.assertComplete());
    screen.getByRole('heading', { name: election.title });
    expect(
      screen.queryByRole('link', { name: new RegExp(election.title) })
    ).not.toBeInTheDocument();
  });

  test('renders election details', () => {
    renderInAppContext(<ElectionScreen />, {
      apiMock,
      auth,
      electionDefinition,
    });

    screen.getByText(
      'Configured with the current election at Wednesday, June 22, 2022 at 12:00:00 AM AKDT.'
    );
    screen.getByRole('heading', { name: election.title });
    screen.getByText(
      new RegExp(`${election.jurisdiction.name}, ${election.state}`)
    );
    screen.getByText('November 3, 2020');

    screen.getButton('Save Configuration Package');
    screen.getButton('Unconfigure Machine');
    expect(
      screen.queryByText('Revert Results to Unofficial')
    ).not.toBeInTheDocument();
  });

  test('has button to revert results to unofficial', async () => {
    renderInAppContext(<ElectionScreen />, {
      apiMock,
      auth,
      electionDefinition,
      isOfficialResults: true,
    });

    await userEvent.click(
      screen.getButton('Revert Election Results to Unofficial')
    );
    let confirmModal = await screen.findByRole('alertdialog');
    within(confirmModal).getByRole('heading', {
      name: 'Revert Election Results to Unofficial',
    });

    await userEvent.click(within(confirmModal).getButton('Cancel'));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    apiMock.apiClient.revertResultsToUnofficial.expectCallWith().resolves();
    await userEvent.click(
      screen.getButton('Revert Election Results to Unofficial')
    );
    confirmModal = await screen.findByRole('alertdialog');
    await userEvent.click(
      within(confirmModal).getButton('Revert Election Results to Unofficial')
    );
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
  });
});

describe('as election manager', () => {
  const auth: DippedSmartCardAuth.ElectionManagerLoggedIn = {
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  test('renders election details', () => {
    renderInAppContext(<ElectionScreen />, {
      apiMock,
      auth,
      electionDefinition,
    });

    screen.getByText(
      'Configured with the current election at Wednesday, June 22, 2022 at 12:00:00 AM AKDT.'
    );
    screen.getByRole('heading', { name: election.title });
    screen.getByText(
      new RegExp(`${election.jurisdiction.name}, ${election.state}`)
    );
    screen.getByText('November 3, 2020');

    screen.getButton('Save Configuration Package');
  });
});

describe('Save Backup', () => {
  const auth: DippedSmartCardAuth.ElectionManagerLoggedIn = {
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  test('is offered when backup and restore are enabled', () => {
    featureFlagMock.enableFeatureFlag(
      BooleanEnvironmentVariableName.ENABLE_ADMIN_BACKUP_RESTORE
    );
    renderInAppContext(<ElectionScreen />, {
      apiMock,
      auth,
      electionDefinition,
    });
    screen.getButton('Save Backup');
  });

  test('is hidden when backup and restore are disabled', () => {
    renderInAppContext(<ElectionScreen />, {
      apiMock,
      auth,
      electionDefinition,
    });
    expect(
      screen.queryByRole('button', { name: 'Save Backup' })
    ).not.toBeInTheDocument();
  });
});
