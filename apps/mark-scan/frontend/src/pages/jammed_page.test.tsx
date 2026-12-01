import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import { createMemoryHistory } from 'history';
import { Router } from 'react-router-dom';
import {
  createApiMock,
  type ApiMock,
} from '../../test/helpers/mock_api_client.tsx';
import { render, screen } from '../../test/react_testing_library.tsx';
import { JammedPage } from './jammed_page.tsx';
import { RemoveJammedSheetScreen } from './remove_jammed_sheet_screen.tsx';
import {
  mockCardlessVoterLoggedInAuth,
  mockPollWorkerAuth,
} from '../../test/helpers/mock_auth.ts';

const electionGeneralDefinition = readElectionGeneralDefinition();

vi.mock(import('./remove_jammed_sheet_screen.tsx'));

let apiMock: ApiMock;
beforeEach(() => {
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

beforeEach(() => {
  vi.mocked(RemoveJammedSheetScreen).mockImplementation(() => (
    <div>mockRemoveJammedSheetScreen</div>
  ));
});

test('renders voter-facing content for cardless voter session', () => {
  const mockHistory = createMemoryHistory();

  vi.mocked(RemoveJammedSheetScreen).mockImplementation(() => (
    <div>mockRemoveJammedSheetScreen</div>
  ));

  render(
    <Router history={mockHistory}>
      <JammedPage
        authStatus={mockCardlessVoterLoggedInAuth(electionGeneralDefinition)}
        votes={{ contest1: ['yes'] }}
      />
    </Router>
  );

  screen.getByText(/alert a poll worker/i);
  expect(
    screen.queryByText('mockRemoveJammedSheetScreen')
  ).not.toBeInTheDocument();
  expect(mockHistory.location.pathname).toEqual('/ready-to-review');
});

test('renders poll-worker-facing content for poll worker auth', () => {
  const mockHistory = createMemoryHistory();

  vi.mocked(RemoveJammedSheetScreen).mockImplementation(() => (
    <div>mockRemoveJammedSheetScreen</div>
  ));

  render(
    <Router history={mockHistory}>
      <JammedPage
        authStatus={mockPollWorkerAuth(electionGeneralDefinition)}
        votes={{ contest1: ['yes'] }}
      />
    </Router>
  );

  screen.getByText('mockRemoveJammedSheetScreen');
  expect(screen.queryByText(/alert a poll worker/i)).not.toBeInTheDocument();
  expect(mockHistory.location.pathname).toEqual('/ready-to-review');
});

test('renders poll-worker-facing content for logged-out auth', () => {
  const mockHistory = createMemoryHistory();

  vi.mocked(RemoveJammedSheetScreen).mockImplementation(() => (
    <div>mockRemoveJammedSheetScreen</div>
  ));

  render(
    <Router history={mockHistory}>
      <JammedPage authStatus={{ status: 'logged_out', reason: 'no_card' }} />
    </Router>
  );

  screen.getByText('mockRemoveJammedSheetScreen');
  expect(screen.queryByText(/alert a poll worker/i)).not.toBeInTheDocument();
});
