import { afterEach, beforeEach, test, vi } from 'vitest';

import { userEvent } from '@testing-library/user-event';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import { anyPollingPlace } from '@votingworks/types';
import {
  fireEvent,
  render,
  act,
  screen,
  within,
} from '../test/react_testing_library.tsx';
import { App } from './app.tsx';

import { advanceTimersAndPromises } from '../test/helpers/timers.ts';

import { presidentContest } from '../test/helpers/election.ts';
import {
  type ApiMock,
  createApiMock,
} from '../test/helpers/mock_api_client.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
  });
  apiMock = createApiMock();
  apiMock.expectGetSystemSettings();
});

afterEach(async () => {
  await vi.waitFor(() => {
    apiMock.mockApiClient.assertComplete();
  });
});

test('Single Seat Contest', async () => {
  // ====================== BEGIN CONTEST SETUP ====================== //

  const electionDefinition = readElectionGeneralDefinition();
  const pollingPlace = anyPollingPlace(electionDefinition.election);
  const [precinctId] = Object.keys(pollingPlace.precincts);

  apiMock.expectGetMachineConfig();
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.expectGetElectionState({
    pollingPlaceId: pollingPlace.id,
    pollsState: 'polls_open',
  });

  render(<App apiClient={apiMock.mockApiClient} />);
  await advanceTimersAndPromises();

  // Start voter session
  apiMock.setAuthStatusCardlessVoterLoggedIn({
    ballotStyleId: '12',
    precinctId: precinctId!,
  });

  // Go to First Contest
  await userEvent.click(await screen.findByText('Start Voting'));
  await advanceTimersAndPromises();

  // ====================== END CONTEST SETUP ====================== //

  const candidate0 = presidentContest.candidates[0]!.name;
  const candidate1 = presidentContest.candidates[1]!.name;

  screen.getByText(presidentContest.title);

  // Select first candidate
  fireEvent.click(screen.getByText(candidate0));
  await advanceTimersAndPromises();

  // Select second candidate
  fireEvent.click(screen.getByText(candidate1));
  await advanceTimersAndPromises();

  // Overvote modal is displayed
  within(screen.getByRole('alertdialog')).getByText(/you must first deselect/i);

  // Close the modal
  fireEvent.click(screen.getByText('Continue'));
  await advanceTimersAndPromises();

  // First candidate is selected
  screen.getByRole('option', { name: new RegExp(candidate0), selected: true });

  // Second candidate is NOT selected
  screen.getByRole('option', { name: new RegExp(candidate1), selected: false });

  // Deselect the first candidate
  fireEvent.click(screen.getByText(candidate0));

  // Check that the aria label was updated to be include 'deselected' and is then updated back to the original state
  screen.getByRole('option', {
    name: new RegExp(`Deselected.+${candidate0}`),
    selected: false,
  });
  screen.getByRole('option', {
    name: new RegExp(`^${candidate1}`),
    selected: false,
  });
  act(() => {
    vi.advanceTimersByTime(101);
  });
  screen.getByRole('option', {
    name: new RegExp(`^${candidate0}`),
    selected: false,
  });

  await advanceTimersAndPromises();
});
