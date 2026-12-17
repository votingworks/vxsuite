import { afterEach, beforeEach, expect, test } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { createMemoryHistory } from 'history';
import { err, ok } from '@votingworks/basics';
import type { RegisteredVoterCountsUpdate } from '@votingworks/election-definition-backend';
import type {
  ElectionRegisteredVoterCountsByParty,
  Precinct,
} from '@votingworks/types';
import {
  createMockApiClient,
  type MockApiClient,
  provideApi,
} from '../test/api_helpers.tsx';
import { render, screen } from '../test/react_testing_library.ts';
import { withRoute } from '../test/routing_helpers.tsx';
import {
  RegisteredVoterCountsEditor,
  type RegisteredVoterCountsEditorProps,
} from './registered_voter_counts_editor.tsx';

const electionId = 'election-1';
const viewPath = `/elections/${electionId}/registered-voters`;
const editPath = `${viewPath}/edit`;

const precincts: Precinct[] = [
  { id: 'precinct-1', name: 'Precinct 1', districtIds: ['district-1'] },
  {
    id: 'precinct-2',
    name: 'Precinct 2',
    splits: [
      { id: 'split-2a', name: 'Split 2A', districtIds: ['district-1'] },
      { id: 'split-2b', name: 'Split 2B', districtIds: [] },
    ],
  },
  { id: 'precinct-3', name: 'Precinct 3', districtIds: [] },
];

const savedCounts: ElectionRegisteredVoterCountsByParty = {
  'precinct-1': { total: 30 },
  'precinct-2': {
    splits: {
      'split-2a': { total: 20, byParty: { 'party-1': 20 } },
      'split-2b': { total: 7 },
    },
  },
};

let apiMock: MockApiClient;

beforeEach(() => {
  apiMock = createMockApiClient();
});

afterEach(() => {
  apiMock.assertComplete();
});

function renderEditor({
  savedPrecincts = precincts,
  counts = savedCounts,
  props = {},
}: {
  savedPrecincts?: Precinct[];
  counts?: ElectionRegisteredVoterCountsByParty;
  props?: Partial<RegisteredVoterCountsEditorProps>;
} = {}) {
  apiMock.listPrecincts
    .expectRepeatedCallsWith({ electionId })
    .resolves(savedPrecincts);
  apiMock.getRegisteredVoterCounts
    .expectCallWith({ electionId })
    .resolves(counts);
  const history = createMemoryHistory({ initialEntries: [viewPath] });
  render(
    provideApi(
      apiMock,
      withRoute(
        <RegisteredVoterCountsEditor electionId={electionId} {...props} />,
        { paramPath: '/elections/:electionId/registered-voters', history }
      )
    )
  );
  return history;
}

function getTotal(rowName: string): HTMLInputElement {
  return screen.getByRole('spinbutton', { name: `${rowName} Total` });
}

async function setTotal(rowName: string, value: string) {
  const input = getTotal(rowName);
  await userEvent.clear(input);
  if (value !== '') {
    await userEvent.type(input, value);
  }
}

function expectUpdate(input: RegisteredVoterCountsUpdate) {
  return apiMock.updateRegisteredVoterCounts.expectCallWith(input);
}

test('shows saved totals for precincts and splits, read-only until editing', async () => {
  renderEditor();

  await screen.findByRole('columnheader', { name: 'Total' });
  expect(
    screen.getAllByRole('columnheader').map((header) => header.textContent)
  ).toEqual(['Precinct', 'Total']);
  expect(screen.getByRole('rowheader', { name: 'Precinct 2' })).toBeDefined();

  expect(getTotal('Precinct 1')).toHaveValue(30);
  expect(getTotal('Split 2A')).toHaveValue(20);
  expect(getTotal('Split 2B')).toHaveValue(7);
  expect(getTotal('Precinct 3')).toHaveValue(null);

  for (const input of screen.getAllByRole('spinbutton')) {
    expect(input).toBeDisabled();
  }
  expect(screen.queryButton('Save')).toBeNull();
});

test('saves edited precincts together', async () => {
  const history = renderEditor();

  await userEvent.click(await screen.findButton('Edit Registered Voters'));
  expect(history.location.pathname).toEqual(editPath);
  expect(getTotal('Precinct 1')).toBeEnabled();

  await setTotal('Precinct 1', '40');
  await setTotal('Split 2B', '9');
  await setTotal('Precinct 3', '1000');

  const updatedCounts: ElectionRegisteredVoterCountsByParty = {
    'precinct-1': { total: 40 },
    'precinct-2': {
      splits: {
        'split-2a': { total: 20, byParty: { 'party-1': 20 } },
        'split-2b': { total: 9 },
      },
    },
    'precinct-3': { total: 1000 },
  };
  expectUpdate({
    electionId,
    precincts: precincts.map((precinct) => ({
      precinctId: precinct.id,
      registeredVoterCounts: updatedCounts[precinct.id],
    })),
  }).resolves(ok());
  apiMock.getRegisteredVoterCounts
    .expectCallWith({ electionId })
    .resolves(updatedCounts);
  await userEvent.click(screen.getButton('Save'));

  await screen.findButton('Edit Registered Voters');
  expect(history.location.pathname).toEqual(viewPath);
  expect(getTotal('Precinct 3')).toHaveValue(1000);
  expect(getTotal('Precinct 3')).toBeDisabled();
});

test('clearing a total clears its count', async () => {
  renderEditor();

  await userEvent.click(await screen.findButton('Edit Registered Voters'));
  await setTotal('Precinct 1', '');
  await setTotal('Split 2B', '');

  expectUpdate({
    electionId,
    precincts: [
      { precinctId: 'precinct-1', registeredVoterCounts: undefined },
      {
        precinctId: 'precinct-2',
        registeredVoterCounts: {
          splits: { 'split-2a': { total: 20, byParty: { 'party-1': 20 } } },
        },
      },
    ],
  }).resolves(ok());
  const { 'precinct-1': _, ...remainingCounts } = savedCounts;
  apiMock.getRegisteredVoterCounts
    .expectCallWith({ electionId })
    .resolves(remainingCounts);
  await userEvent.click(screen.getButton('Save'));

  await screen.findButton('Edit Registered Voters');
  expect(getTotal('Precinct 1')).toHaveValue(null);
});

test('clearing every split of a precinct clears its counts', async () => {
  renderEditor();

  await userEvent.click(await screen.findButton('Edit Registered Voters'));
  await setTotal('Split 2A', '');
  await setTotal('Split 2B', '');

  expectUpdate({
    electionId,
    precincts: [{ precinctId: 'precinct-2', registeredVoterCounts: undefined }],
  }).resolves(ok());
  const { 'precinct-2': _, ...remainingCounts } = savedCounts;
  apiMock.getRegisteredVoterCounts
    .expectCallWith({ electionId })
    .resolves(remainingCounts);
  await userEvent.click(screen.getButton('Save'));

  await screen.findButton('Edit Registered Voters');
});

test('cancel discards edits', async () => {
  const history = renderEditor();

  await userEvent.click(await screen.findButton('Edit Registered Voters'));
  await setTotal('Precinct 1', '99');
  await userEvent.click(screen.getButton('Cancel'));

  expect(history.location.pathname).toEqual(viewPath);
  expect(getTotal('Precinct 1')).toHaveValue(30);
});

test('shows an error when the counts include a party not in the election', async () => {
  const history = renderEditor();

  await userEvent.click(await screen.findButton('Edit Registered Voters'));
  await setTotal('Split 2B', '8');
  expectUpdate({
    electionId,
    precincts: [
      {
        precinctId: 'precinct-2',
        registeredVoterCounts: {
          splits: {
            'split-2a': { total: 20, byParty: { 'party-1': 20 } },
            'split-2b': { total: 8 },
          },
        },
      },
    ],
  }).resolves(err('invalid-registered-voter-count-party'));
  await userEvent.click(screen.getButton('Save'));

  const errorMessage =
    /Registered voter counts may only include parties in this election/;
  await screen.findByText(errorMessage);
  expect(history.location.pathname).toEqual(editPath);

  await userEvent.click(screen.getButton('Cancel'));
  expect(screen.queryByText(errorMessage)).toBeNull();
});

test('cannot be edited when locked', async () => {
  renderEditor({ props: { isLocked: true } });

  await screen.findByRole('columnheader', { name: 'Total' });
  expect(screen.queryButton('Edit Registered Voters')).toBeNull();
  expect(getTotal('Precinct 1')).toBeDisabled();
});

test('cannot be edited without precincts', async () => {
  renderEditor({ savedPrecincts: [], counts: {} });

  await screen.findByText(
    "You haven't added any precincts to this election yet."
  );
  expect(screen.getButton('Edit Registered Voters')).toBeDisabled();
});
