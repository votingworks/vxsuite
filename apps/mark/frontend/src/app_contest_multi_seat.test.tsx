import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { userEvent } from '@testing-library/user-event';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import { anyPollingPlace } from '@votingworks/types';
import {
  fireEvent,
  render,
  screen,
  within,
} from '../test/react_testing_library.tsx';
import { App } from './app.tsx';

import { advanceTimersAndPromises } from '../test/helpers/timers.ts';

import { countyCommissionersContest } from '../test/helpers/election.ts';
import {
  type ApiMock,
  createApiMock,
} from '../test/helpers/mock_api_client.tsx';

const electionGeneralDefinition = readElectionGeneralDefinition();

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
  });
  apiMock = createApiMock();
  apiMock.expectGetSystemSettings();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

test('Single Seat Contest', async () => {
  // ====================== BEGIN CONTEST SETUP ====================== //

  const electionDefinition = readElectionGeneralDefinition();
  const pollingPlace = anyPollingPlace(electionDefinition.election);
  const [precinctId] = Object.keys(pollingPlace.precincts);

  apiMock.expectGetMachineConfig();
  apiMock.expectGetElectionRecord(electionGeneralDefinition);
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

  const candidate0 = countyCommissionersContest.candidates[0]!;
  const candidate1 = countyCommissionersContest.candidates[1]!;
  const candidate2 = countyCommissionersContest.candidates[2]!;
  const candidate3 = countyCommissionersContest.candidates[3]!;
  const candidate4 = countyCommissionersContest.candidates[4]!;

  // Advance to multi-seat contest
  while (!screen.queryByText(countyCommissionersContest.title)) {
    fireEvent.click(screen.getByText('Next'));
    await advanceTimersAndPromises();
  }

  // Select 5 candidates for 4 seats
  fireEvent.click(screen.getByText(candidate0.name));
  await advanceTimersAndPromises();
  fireEvent.click(screen.getByText(candidate1.name));
  await advanceTimersAndPromises();
  fireEvent.click(screen.getByText(candidate2.name));
  await advanceTimersAndPromises();
  fireEvent.click(screen.getByText(candidate3.name));
  await advanceTimersAndPromises();
  fireEvent.click(screen.getByText(candidate4.name));
  await advanceTimersAndPromises();

  // Overvote modal is displayed
  within(screen.getByRole('alertdialog')).getByText(/you must first deselect/i);

  // Go to Review Screen
  while (!screen.queryByText('Review Your Votes')) {
    fireEvent.click(screen.getByText('Next'));
    await advanceTimersAndPromises();
  }

  // Expect to see the first four selected candidates
  expect(screen.getByText(candidate0.name)).toBeTruthy();
  expect(screen.getByText(candidate1.name)).toBeTruthy();
  expect(screen.getByText(candidate2.name)).toBeTruthy();
  expect(screen.getByText(candidate3.name)).toBeTruthy();
});
