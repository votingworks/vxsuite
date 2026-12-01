import { beforeEach, describe, expect, test, vi } from 'vitest';
import { advancePromises } from '@votingworks/test-utils';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import { anyPollingPlace, DEFAULT_SYSTEM_SETTINGS } from '@votingworks/types';

import React from 'react';
import { AUTH_STATUS_POLLING_INTERVAL_MS } from '@votingworks/ui';
import { PollWorkerScreen } from './pages/poll_worker_screen.tsx';
import { VoterFlow } from './voter_flow.tsx';
import { AppRoot, POLL_WORKER_AUTH_REQUIRED_STATES } from './app_root.tsx';
import { render } from '../test/test_utils.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../test/helpers/mock_api_client.tsx';
import {
  mockCardlessVoterLoggedInAuth,
  mockPollWorkerAuth,
} from '../test/helpers/mock_auth.ts';
import { screen } from '../test/react_testing_library.tsx';
import { PollWorkerAuthEndedUnexpectedlyPage } from './pages/poll_worker_auth_ended_unexpectedly_page.tsx';

const electionGeneralDefinition = readElectionGeneralDefinition();

vi.mock(import('./voter_flow.tsx'));
vi.mock(import('./pages/poll_worker_screen.tsx'));
vi.mock(import('./pages/poll_worker_auth_ended_unexpectedly_page.tsx'));

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
  });
  apiMock = createApiMock();
});

test('setVotes action', async () => {
  const electionDefinition = electionGeneralDefinition;
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.setAuthStatus(mockPollWorkerAuth(electionDefinition));
  apiMock.expectGetMachineConfig();
  apiMock.expectGetSystemSettings(DEFAULT_SYSTEM_SETTINGS);
  apiMock.setPaperHandlerState('not_accepting_paper');
  apiMock.expectGetElectionState({
    pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
    pollsState: 'polls_open',
  });

  vi.mocked(PollWorkerScreen).mockImplementation((props) => {
    const { setVotes } = props;
    React.useEffect(() => setVotes({ contest2: ['yes'] }), [setVotes]);

    return <div>MockPollWorkerScreen</div>;
  });

  render(<AppRoot />, {
    apiMock,
    electionDefinition,
  });

  await screen.findByText('MockPollWorkerScreen', undefined);

  vi.mocked(VoterFlow).mockImplementation((props) => {
    const { votes } = props;
    expect(votes).toEqual({ contest2: ['yes'] });

    return <div>MockVoterFlow</div>;
  });

  apiMock.setAuthStatus(mockCardlessVoterLoggedInAuth(electionDefinition));
  apiMock.setPaperHandlerState('waiting_for_ballot_data');

  await vi.advanceTimersByTimeAsync(AUTH_STATUS_POLLING_INTERVAL_MS * 2);
  await screen.findByText('MockVoterFlow');
});

describe('renders PollWorkerAuthEndedUnexpectedlyPage for relevant states:', () => {
  const electionDefinition = electionGeneralDefinition;

  beforeEach(() => {
    apiMock.expectGetElectionRecord(electionDefinition);
    apiMock.expectGetMachineConfig();
    apiMock.expectGetSystemSettings(DEFAULT_SYSTEM_SETTINGS);
    apiMock.expectGetElectionState({
      pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
      pollsState: 'polls_open',
    });
  });

  test.each([...POLL_WORKER_AUTH_REQUIRED_STATES])(
    `state: %s`,
    async (state) => {
      vi.mocked(PollWorkerAuthEndedUnexpectedlyPage).mockImplementation(() => (
        <div>MockUnexpectedAuthScreen</div>
      ));

      apiMock.setAuthStatus(mockCardlessVoterLoggedInAuth(electionDefinition));
      apiMock.setPaperHandlerState(state);

      const { container } = render(<AppRoot />, {
        apiMock,
        electionDefinition,
      });
      await advancePromises();

      expect(container).toHaveTextContent('MockUnexpectedAuthScreen');
    }
  );
});

test('scanner open alarm screen', async () => {
  const electionDefinition = electionGeneralDefinition;
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.setAuthStatus(mockCardlessVoterLoggedInAuth(electionDefinition));
  apiMock.expectGetMachineConfig();
  apiMock.expectGetSystemSettings(DEFAULT_SYSTEM_SETTINGS);
  apiMock.expectGetElectionState({
    pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
    pollsState: 'polls_open',
  });

  apiMock.setPaperHandlerState('cover_open_unauthorized');

  vi.mocked(PollWorkerScreen).mockImplementation((props) => {
    const { setVotes } = props;
    React.useEffect(() => setVotes({ contest2: ['yes'] }), [setVotes]);

    return <div>MockPollWorkerScreen</div>;
  });

  render(<AppRoot />, { apiMock, electionDefinition });

  await screen.findByText('Printer Cover is Open');
});
