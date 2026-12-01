import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';

import { getContestDistrictName } from '@votingworks/types';
import { userEvent } from '@testing-library/user-event';
import {
  fireEvent,
  render,
  within,
  act,
  screen,
} from '../test/react_testing_library.tsx';
import { App } from './app.tsx';

import { withMarkup } from '../test/helpers/with_markup.ts';

import { advanceTimersAndPromises } from '../test/helpers/timers.ts';

import { measure102Contest } from '../test/helpers/election.ts';
import {
  type ApiMock,
  createApiMock,
} from '../test/helpers/mock_api_client.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
  });
  window.location.href = '/';
  apiMock = createApiMock();
  apiMock.expectGetSystemSettings();
  apiMock.setPaperHandlerState('waiting_for_ballot_data');
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

test('Single Seat Contest', async () => {
  // ====================== BEGIN CONTEST SETUP ====================== //

  const electionDefinition = readElectionGeneralDefinition();
  const precinctId = '23';
  const pollingPlaceId = `${precinctId}-polling-place`;

  apiMock.expectGetMachineConfig();
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.expectGetElectionState({
    pollingPlaceId,
    pollsState: 'polls_open',
  });

  render(<App apiClient={apiMock.mockApiClient} />);
  await advanceTimersAndPromises();

  // Start voter session
  apiMock.setAuthStatusCardlessVoterLoggedIn({
    ballotStyleId: '12',
    precinctId,
  });

  // Go to First Contest
  await userEvent.click(await screen.findByText('Start Voting'));
  await advanceTimersAndPromises();

  // ====================== END CONTEST SETUP ====================== //

  const getByTextWithMarkup = withMarkup(screen.getByText);

  // Advance to multi-seat contest
  while (!screen.queryByRole('heading', { name: measure102Contest.title })) {
    fireEvent.click(screen.getByText('Next'));
    await advanceTimersAndPromises();
  }

  const contestChoices = within(screen.getByTestId('contest-choices'));

  // Select Yes
  fireEvent.click(contestChoices.getByText('Yes'));
  contestChoices.getByRole('option', { name: /Selected.+Yes/, selected: true });

  // Unselect Yes
  fireEvent.click(contestChoices.getByText('Yes'));

  // Check that the aria label was updated to be deselected properly and is then removed
  contestChoices.getByRole('option', {
    name: /Deselected.+Yes/,
    selected: false,
  });
  contestChoices.getByRole('option', { name: /\bNo\b/, selected: false });
  act(() => {
    vi.advanceTimersByTime(101);
  });
  contestChoices.getByRole('option', { name: /\bYes\b/, selected: false });

  // Select Yes
  fireEvent.click(contestChoices.getByText('Yes'));
  contestChoices.getByRole('option', { name: /Yes/, selected: true });

  // Select No
  fireEvent.click(contestChoices.getByText('No'));
  contestChoices.getByRole('option', {
    name: /\bNo\b/,
    hidden: true, // Hidden by overvote modal.
    selected: false,
  });

  // Overvote modal is displayed
  within(screen.getByRole('alertdialog')).getByText(/first deselect/i);
  fireEvent.click(screen.getByText('Continue'));
  await advanceTimersAndPromises(); // For 200ms Delay in closing modal

  // Go to review page and confirm write in exists
  while (!screen.queryByText('Review Your Votes')) {
    fireEvent.click(screen.getByText('Next'));
    await advanceTimersAndPromises();
  }

  const reviewTitle = getByTextWithMarkup(
    `${getContestDistrictName(electionDefinition.election, measure102Contest)}${
      measure102Contest.title
    }`
  );
  const siblingTextContent =
    (reviewTitle.nextSibling && reviewTitle.nextSibling.textContent) || '';
  expect(siblingTextContent.trim()).toEqual('Yes');
});
