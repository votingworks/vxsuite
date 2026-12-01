import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { hasTextAcrossElements } from '@votingworks/test-utils';
import { userEvent } from '@testing-library/user-event';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import { anyPollingPlace } from '@votingworks/types';
import { screen, waitFor, within } from '../test/react_testing_library.tsx';
import { buildApp } from '../test/helpers/build_app.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../test/helpers/mock_api_client.tsx';

const electionGeneralDefinition = readElectionGeneralDefinition();
const pollingPlace = anyPollingPlace(electionGeneralDefinition.election);

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
  });
  window.location.href = '/';
  apiMock = createApiMock();
  apiMock.expectGetMachineConfig();
  apiMock.expectGetSystemSettings();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

vi.setConfig({
  testTimeout: 15_000,
});

test('full polls flow', async () => {
  apiMock = createApiMock();
  apiMock.expectGetMachineConfig();
  apiMock.expectGetSystemSettings();
  apiMock.expectGetElectionRecord(electionGeneralDefinition);
  apiMock.expectGetElectionState({
    pollingPlaceId: pollingPlace.id,
    pollsState: 'polls_closed_initial',
  });
  const { renderApp } = buildApp(apiMock);

  renderApp();
  await screen.findByText('Polls Closed');
  screen.getByText('Insert a poll worker card to open.');

  // Open Polls
  apiMock.setAuthStatusPollWorkerLoggedIn(electionGeneralDefinition);
  apiMock.expectSetPollsState('polls_open');
  apiMock.expectGetElectionState({
    pollsState: 'polls_open',
  });
  await screen.findByText(hasTextAcrossElements('Polls: Closed'));
  await userEvent.click(screen.getByText('Open Polls'));
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getButton('Open Polls')
  );
  await screen.findByText(hasTextAcrossElements('Polls: Open'));
  apiMock.setAuthStatusLoggedOut();
  await screen.findByText('Insert Card');

  // Pause Voting
  apiMock.setAuthStatusPollWorkerLoggedIn(electionGeneralDefinition);
  apiMock.expectSetPollsState('polls_paused');
  apiMock.expectGetElectionState({
    pollsState: 'polls_paused',
  });
  await screen.findByText(hasTextAcrossElements('Polls: Open'));
  await userEvent.click(screen.getByText('Pause Voting'));
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getButton('Pause Voting')
  );
  await screen.findByText(hasTextAcrossElements('Polls: Paused'));
  apiMock.setAuthStatusLoggedOut();
  await screen.findByText('Voting Paused');

  // Resume Voting
  apiMock.setAuthStatusPollWorkerLoggedIn(electionGeneralDefinition);
  apiMock.expectSetPollsState('polls_open');
  apiMock.expectGetElectionState({
    pollsState: 'polls_open',
  });
  await screen.findByText(hasTextAcrossElements('Polls: Paused'));
  await userEvent.click(screen.getByText('Resume Voting'));
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getButton('Resume Voting')
  );
  await screen.findByText(hasTextAcrossElements('Polls: Open'));
  apiMock.setAuthStatusLoggedOut();
  await screen.findByText('Insert Card');

  // Close Polls
  apiMock.setAuthStatusPollWorkerLoggedIn(electionGeneralDefinition);
  apiMock.expectSetPollsState('polls_closed_final');
  apiMock.expectGetElectionState({
    pollsState: 'polls_closed_final',
  });
  await screen.findByText(hasTextAcrossElements('Polls: Open'));
  await userEvent.click(screen.getByText('Close Polls'));
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getButton('Close Polls')
  );
  await screen.findByText(hasTextAcrossElements('Polls: Closed'));
  apiMock.setAuthStatusLoggedOut();
  await screen.findByText('Polls Closed');
  screen.getByText('Voting is complete.');
});

test('can close from paused', async () => {
  const { renderApp } = buildApp(apiMock);
  apiMock.expectGetElectionRecord(electionGeneralDefinition);
  apiMock.expectGetElectionState({
    pollingPlaceId: pollingPlace.id,
    pollsState: 'polls_paused',
  });

  renderApp();
  await screen.findByText('Voting Paused');
  screen.getByText('Insert a poll worker card to resume voting.');

  // Close Polls
  apiMock.setAuthStatusPollWorkerLoggedIn(electionGeneralDefinition);
  apiMock.expectSetPollsState('polls_closed_final');
  apiMock.expectGetElectionState({
    pollsState: 'polls_closed_final',
  });
  await screen.findByText(hasTextAcrossElements('Polls: Paused'));
  await userEvent.click(screen.getByText('Close Polls'));
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getButton('Close Polls')
  );
  await screen.findByText(hasTextAcrossElements('Polls: Closed'));
  apiMock.setAuthStatusLoggedOut();
  await screen.findByText('Polls Closed');
  screen.getByText('Voting is complete.');
});

test('no buttons to change polls from closed final', async () => {
  const { renderApp } = buildApp(apiMock);
  apiMock.expectGetElectionRecord(electionGeneralDefinition);
  apiMock.expectGetElectionState({
    pollingPlaceId: pollingPlace.id,
    pollsState: 'polls_closed_final',
  });

  renderApp();
  await screen.findByText('Polls Closed');
  screen.getByText('Voting is complete.');

  apiMock.setAuthStatusPollWorkerLoggedIn(electionGeneralDefinition);
  await screen.findByText(hasTextAcrossElements('Polls: Closed'));
  expect(
    screen.queryByRole('button', { name: /open/i })
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /pause/i })
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /close/i })
  ).not.toBeInTheDocument();
});

test('can reset polls to paused with system administrator card', async () => {
  const { renderApp } = buildApp(apiMock);
  apiMock.expectGetElectionRecord(electionGeneralDefinition);
  apiMock.expectGetElectionState({
    pollingPlaceId: pollingPlace.id,
    pollsState: 'polls_closed_final',
  });

  renderApp();
  await screen.findByText('Polls Closed');
  apiMock.expectGetUsbPortStatus();
  apiMock.setAuthStatusSystemAdministratorLoggedIn();
  apiMock.expectSetPollsState('polls_paused');
  apiMock.expectGetElectionState({
    pollsState: 'polls_paused',
  });

  await userEvent.click(await screen.findByText('Reset Polls to Paused'));
  const modal = await screen.findByRole('alertdialog');
  await userEvent.click(within(modal).getButton('Reset Polls to Paused'));
  await waitFor(() => {
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
  expect(
    screen.getByText('Reset Polls to Paused').closest('button')!
  ).toBeDisabled();

  apiMock.setAuthStatusLoggedOut();
  await screen.findByText('Voting Paused');
});
