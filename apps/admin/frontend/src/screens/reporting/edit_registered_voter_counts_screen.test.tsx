import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMemoryHistory } from 'history';
import { userEvent } from '@testing-library/user-event';
import { readElectionTwoPartyPrimaryDefinition } from '@votingworks/fixtures';
import { ok } from '@votingworks/basics';
import type {
  ElectionRegisteredVoterCountsByParty,
  RegisteredVoterCount,
} from '@votingworks/types';
import { renderInAppContext } from '../../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../../test/helpers/mock_api_client.ts';
import { screen } from '../../../test/react_testing_library.tsx';
import { EditRegisteredVoterCountsScreen } from './edit_registered_voter_counts_screen.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
});

const electionDefinition = readElectionTwoPartyPrimaryDefinition();

const countsByParty: ElectionRegisteredVoterCountsByParty = {
  'precinct-1': { total: 16, byParty: { 0: 8, 1: 5 }, nonpartisan: 3 },
  'precinct-2': { total: 10, byParty: { 0: 4, 1: 6 }, nonpartisan: 0 },
};

function renderScreen({ isOfficialResults = false } = {}) {
  const history = createMemoryHistory({
    initialEntries: ['/reports/voter-turnout/edit'],
  });
  renderInAppContext(<EditRegisteredVoterCountsScreen />, {
    electionDefinition,
    apiMock,
    history,
    isOfficialResults,
  });
  return history;
}

function getCell(rowName: string, column: string): HTMLInputElement {
  return screen.getByRole('spinbutton', { name: `${rowName} ${column}` });
}

test('shows the counts by party in an editable grid under the voter turnout report heading', async () => {
  apiMock.expectGetRegisteredVoterCounts(countsByParty);
  renderScreen();

  await screen.findByRole('columnheader', { name: 'Mammal' });
  expect(
    screen.getByRole('heading', { name: 'Voter Turnout Report' })
  ).toBeDefined();
  expect(screen.getByRole('link', { name: 'Reports' })).toHaveAttribute(
    'href',
    '/reports'
  );
  expect(
    screen.getAllByRole('columnheader').map((header) => header.textContent)
  ).toEqual(['Precinct', 'Mammal', 'Fish', 'Nonpartisan', 'Total']);
  expect(getCell('Precinct 1', 'Mammal')).toHaveValue(8);
  expect(getCell('Precinct 1', 'Mammal')).toBeEnabled();
  expect(screen.queryButton('Edit Registered Voters')).toBeNull();
  expect(screen.getButton('Cancel')).toBeEnabled();
  expect(screen.getButton('Save')).toBeEnabled();
});

test('saves edited counts and returns to the voter turnout report', async () => {
  apiMock.expectGetRegisteredVoterCounts(countsByParty);
  const history = renderScreen();

  const input = await screen.findByRole('spinbutton', {
    name: 'Precinct 1 Mammal',
  });
  await userEvent.clear(input);
  await userEvent.type(input, '10');

  const updatedCount: RegisteredVoterCount = {
    total: 18,
    byParty: { 0: 10, 1: 5 },
    nonpartisan: 3,
  };
  apiMock.apiClient.updateRegisteredVoterCountsAfterConfiguration
    .expectCallWith({
      precincts: [
        { precinctId: 'precinct-1', registeredVoterCounts: updatedCount },
      ],
    })
    .resolves(ok());
  apiMock.expectGetRegisteredVoterCounts({
    ...countsByParty,
    'precinct-1': updatedCount,
  });
  await userEvent.click(screen.getButton('Save'));

  await vi.waitFor(() =>
    expect(history.location.pathname).toEqual('/reports/voter-turnout')
  );
});

test('does not save when a count is blank', async () => {
  apiMock.expectGetRegisteredVoterCounts(countsByParty);
  const history = renderScreen();

  const input = await screen.findByRole('spinbutton', {
    name: 'Precinct 1 Mammal',
  });
  await userEvent.clear(input);
  expect(input).toBeInvalid();
  await userEvent.click(screen.getButton('Save'));

  expect(history.location.pathname).toEqual('/reports/voter-turnout/edit');
});

test('does not save when a row is empty', async () => {
  apiMock.expectGetRegisteredVoterCounts({
    'precinct-1': { total: 500 },
  });
  const history = renderScreen();

  await screen.findByRole('spinbutton', { name: 'Precinct 1 Total' });
  expect(getCell('Precinct 2', 'Total')).toBeInvalid();
  await userEvent.click(screen.getButton('Save'));

  expect(history.location.pathname).toEqual('/reports/voter-turnout/edit');
});

test('does not allow edits once results are official', async () => {
  apiMock.expectGetRegisteredVoterCounts(countsByParty);
  renderScreen({ isOfficialResults: true });

  await screen.findByRole('spinbutton', { name: 'Precinct 1 Mammal' });
  expect(getCell('Precinct 1', 'Mammal')).toBeDisabled();
  expect(screen.queryButton('Save')).toBeNull();
  expect(screen.getButton('Back')).toBeEnabled();
});

test('back returns to the voter turnout report without saving', async () => {
  apiMock.expectGetRegisteredVoterCounts(countsByParty);
  const history = renderScreen();

  const input = await screen.findByRole('spinbutton', {
    name: 'Precinct 1 Mammal',
  });
  await userEvent.clear(input);
  await userEvent.type(input, '10');
  await userEvent.click(screen.getButton('Back'));

  expect(history.location.pathname).toEqual('/reports/voter-turnout');
});

test('cancel returns to the voter turnout report without saving', async () => {
  apiMock.expectGetRegisteredVoterCounts(countsByParty);
  const history = renderScreen();

  const input = await screen.findByRole('spinbutton', {
    name: 'Precinct 1 Mammal',
  });
  await userEvent.clear(input);
  await userEvent.type(input, '10');
  await userEvent.click(screen.getButton('Cancel'));

  expect(history.location.pathname).toEqual('/reports/voter-turnout');
});

test('shows totals when the counts are not broken out by party', async () => {
  apiMock.expectGetRegisteredVoterCounts({
    'precinct-1': { total: 500 },
    'precinct-2': { total: 400 },
  });
  renderScreen();

  await screen.findByRole('spinbutton', { name: 'Precinct 1 Total' });
  expect(
    screen.getAllByRole('columnheader').map((header) => header.textContent)
  ).toEqual(['Precinct', 'Total']);
  expect(getCell('Precinct 1', 'Total')).toHaveValue(500);
});

test('shows empty totals when there are no counts', async () => {
  apiMock.expectGetRegisteredVoterCounts(null);
  renderScreen();

  await screen.findByRole('spinbutton', { name: 'Precinct 1 Total' });
  expect(getCell('Precinct 1', 'Total')).toHaveValue(null);
});
