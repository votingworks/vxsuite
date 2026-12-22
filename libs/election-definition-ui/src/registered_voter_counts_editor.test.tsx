import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { createMemoryHistory } from 'history';
import {
  DateWithoutTime,
  deferred,
  err,
  ok,
  type Result,
} from '@votingworks/basics';
import type {
  ElectionInfo,
  RegisteredVoterCountsUpdate,
  RegisteredVoterCountsUpdateError,
  StateFeaturesConfig,
} from '@votingworks/election-definition-backend';
import {
  type BallotStyle,
  type ElectionRegisteredVoterCountsByParty,
  LanguageCode,
  type Party,
  type Precinct,
  type RegisteredVoterCount,
} from '@votingworks/types';
import {
  createMockApiClient,
  type MockApiClient,
  provideApi,
} from '../test/api_helpers.tsx';
import { act, render, screen } from '../test/react_testing_library.ts';
import { withRoute } from '../test/routing_helpers.tsx';
import {
  hasRegisteredVoterCountsByParty,
  RegisteredVoterCountsEditor,
  type RegisteredVoterCountsEditorProps,
} from './registered_voter_counts_editor.tsx';

const electionId = 'election-1';
const viewPath = `/elections/${electionId}/registered-voters`;
const editPath = `${viewPath}/edit`;

const electionInfo: ElectionInfo = {
  electionId,
  type: 'primary',
  primaryType: 'closed',
  date: new DateWithoutTime('2027-03-02'),
  title: 'Primary Election',
  state: 'Demo State',
  jurisdictionName: 'Demo County',
  seal: '',
  languageCodes: [LanguageCode.ENGLISH],
};

const features: StateFeaturesConfig = {
  REGISTERED_VOTER_COUNTS_BY_PARTY: true,
  NONPARTISAN_REGISTERED_VOTER_COUNT: true,
};

const democraticParty: Party = {
  id: 'party-dem',
  name: 'Democratic',
  fullName: 'Democratic Party',
  abbrev: 'D',
};
const republicanParty: Party = {
  id: 'party-rep',
  name: 'Republican',
  fullName: 'Republican Party',
  abbrev: 'R',
};
const libertarianParty: Party = {
  id: 'party-lib',
  name: 'Libertarian',
  fullName: 'Libertarian Party',
  abbrev: 'L',
};
const parties = [democraticParty, republicanParty, libertarianParty];

const ballotStyles: BallotStyle[] = [democraticParty, republicanParty].map(
  (party) => ({
    id: `ballot-style-${party.id}`,
    groupId: `ballot-style-${party.id}`,
    precincts: ['precinct-1'],
    districts: ['district-1'],
    partyId: party.id,
    languages: [LanguageCode.ENGLISH],
  })
);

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
  'precinct-1': {
    total: 30,
    byParty: { [democraticParty.id]: 10, [republicanParty.id]: 15 },
    nonpartisan: 5,
  },
  'precinct-2': {
    splits: {
      'split-2a': {
        total: 20,
        byParty: { [democraticParty.id]: 5, [republicanParty.id]: 10 },
        nonpartisan: 5,
      },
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
  info = electionInfo,
  stateFeatures = features,
  savedPrecincts = precincts,
  counts = savedCounts,
  props = {},
}: {
  info?: ElectionInfo;
  stateFeatures?: StateFeaturesConfig;
  savedPrecincts?: Precinct[];
  counts?: ElectionRegisteredVoterCountsByParty;
  props?: Partial<RegisteredVoterCountsEditorProps>;
} = {}) {
  apiMock.getElectionInfo
    .expectRepeatedCallsWith({ electionId })
    .resolves(info);
  apiMock.getStateFeatures
    .expectRepeatedCallsWith({ electionId })
    .resolves(stateFeatures);
  apiMock.listParties.expectRepeatedCallsWith({ electionId }).resolves(parties);
  apiMock.listBallotStyles
    .expectRepeatedCallsWith({ electionId })
    .resolves(ballotStyles);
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

function getCell(rowName: string, column: string): HTMLInputElement {
  return screen.getByRole('spinbutton', { name: `${rowName} ${column}` });
}

async function setCell(rowName: string, column: string, value: string) {
  const input = getCell(rowName, column);
  await userEvent.clear(input);
  if (value !== '') {
    await userEvent.type(input, value);
  }
}

function getTotal(rowKey: string): string | null {
  return screen.getByTestId(`${rowKey}-total`).textContent;
}

function expectUpdate(input: RegisteredVoterCountsUpdate) {
  return apiMock.updateRegisteredVoterCounts.expectCallWith(input);
}

test('shows saved counts for parties with ballot styles, read-only until editing', async () => {
  renderEditor();

  await screen.findByRole('columnheader', { name: 'Democratic' });
  expect(
    screen.getAllByRole('columnheader').map((header) => header.textContent)
  ).toEqual(['Precinct', 'Democratic', 'Republican', 'Nonpartisan', 'Total']);
  expect(screen.getByRole('rowheader', { name: 'Precinct 2' })).toBeDefined();

  expect(getCell('Precinct 1', 'Democratic')).toHaveValue(10);
  expect(getCell('Precinct 1', 'Republican')).toHaveValue(15);
  expect(getCell('Precinct 1', 'Nonpartisan')).toHaveValue(5);
  expect(getTotal('precinct-1')).toEqual('30');
  expect(getCell('Split 2A', 'Democratic')).toHaveValue(5);
  expect(getTotal('split-2a')).toEqual('20');
  expect(getCell('Split 2B', 'Democratic')).toHaveValue(null);
  expect(getTotal('split-2b')).toEqual('7');
  expect(getCell('Precinct 3', 'Democratic')).toHaveValue(null);
  expect(getTotal('precinct-3')).toEqual('');

  for (const input of screen.getAllByRole('spinbutton')) {
    expect(input).toBeDisabled();
  }
  expect(screen.queryButton('Save')).toBeNull();
});

test('saves edited precincts together', async () => {
  const history = renderEditor();

  await userEvent.click(await screen.findButton('Edit Registered Voters'));
  expect(history.location.pathname).toEqual(editPath);
  expect(getCell('Precinct 1', 'Democratic')).toBeEnabled();

  await setCell('Precinct 1', 'Democratic', '12');
  expect(getTotal('precinct-1')).toEqual('32');
  await setCell('Split 2A', 'Republican', '11');
  expect(getTotal('split-2a')).toEqual('21');
  await setCell('Precinct 3', 'Democratic', '1000');
  expect(getCell('Precinct 3', 'Republican')).toHaveValue(0);
  expect(getCell('Precinct 3', 'Nonpartisan')).toHaveValue(0);
  expect(getTotal('precinct-3')).toEqual((1000).toLocaleString());

  const updatedCounts: ElectionRegisteredVoterCountsByParty = {
    'precinct-1': {
      total: 32,
      byParty: { [democraticParty.id]: 12, [republicanParty.id]: 15 },
      nonpartisan: 5,
    },
    'precinct-2': {
      splits: {
        'split-2a': {
          total: 21,
          byParty: { [democraticParty.id]: 5, [republicanParty.id]: 11 },
          nonpartisan: 5,
        },
        'split-2b': { total: 7 },
      },
    },
    'precinct-3': {
      total: 1000,
      byParty: { [democraticParty.id]: 1000, [republicanParty.id]: 0 },
      nonpartisan: 0,
    },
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
  expect(getCell('Precinct 3', 'Republican')).toHaveValue(0);
  expect(getCell('Precinct 3', 'Republican')).toBeDisabled();
});

test('clearing every cell of a precinct clears its counts', async () => {
  renderEditor();

  await userEvent.click(await screen.findButton('Edit Registered Voters'));
  for (const column of ['Democratic', 'Republican', 'Nonpartisan']) {
    await setCell('Precinct 1', column, '');
  }
  expect(getTotal('precinct-1')).toEqual('');

  expectUpdate({
    electionId,
    precincts: [{ precinctId: 'precinct-1', registeredVoterCounts: undefined }],
  }).resolves(ok());
  const { 'precinct-1': _, ...remainingCounts } = savedCounts;
  apiMock.getRegisteredVoterCounts
    .expectCallWith({ electionId })
    .resolves(remainingCounts);
  await userEvent.click(screen.getButton('Save'));

  await screen.findButton('Edit Registered Voters');
  expect(getTotal('precinct-1')).toEqual('');
});

test('clearing every split of a precinct clears its counts', async () => {
  renderEditor({ counts: { 'precinct-2': savedCounts['precinct-2']! } });

  await userEvent.click(await screen.findButton('Edit Registered Voters'));
  await setCell('Split 2B', 'Democratic', '1');
  for (const column of ['Democratic', 'Republican', 'Nonpartisan']) {
    await setCell('Split 2A', column, '');
    await setCell('Split 2B', column, '');
  }

  expectUpdate({
    electionId,
    precincts: [{ precinctId: 'precinct-2', registeredVoterCounts: undefined }],
  }).resolves(ok());
  apiMock.getRegisteredVoterCounts.expectCallWith({ electionId }).resolves({});
  await userEvent.click(screen.getButton('Save'));

  await screen.findButton('Edit Registered Voters');
});

test('a cleared cell in a row with other counts saves as 0', async () => {
  renderEditor();

  await userEvent.click(await screen.findButton('Edit Registered Voters'));
  await setCell('Precinct 1', 'Republican', '');
  await setCell('Precinct 1', 'Nonpartisan', '');
  expect(getTotal('precinct-1')).toEqual('10');

  const precinct1Count: RegisteredVoterCount = {
    total: 10,
    byParty: { [democraticParty.id]: 10, [republicanParty.id]: 0 },
    nonpartisan: 0,
  };
  expectUpdate({
    electionId,
    precincts: [
      { precinctId: 'precinct-1', registeredVoterCounts: precinct1Count },
    ],
  }).resolves(ok());
  apiMock.getRegisteredVoterCounts
    .expectCallWith({ electionId })
    .resolves({ ...savedCounts, 'precinct-1': precinct1Count });
  await userEvent.click(screen.getButton('Save'));

  await screen.findButton('Edit Registered Voters');
  expect(getCell('Precinct 1', 'Republican')).toHaveValue(0);
});

test('leaving during a save stays on the new page when the save finishes', async () => {
  const history = renderEditor();

  await userEvent.click(await screen.findButton('Edit Registered Voters'));
  await setCell('Precinct 1', 'Democratic', '12');
  const save = deferred<Result<void, RegisteredVoterCountsUpdateError>>();
  expectUpdate({
    electionId,
    precincts: [
      {
        precinctId: 'precinct-1',
        registeredVoterCounts: {
          total: 32,
          byParty: { [democraticParty.id]: 12, [republicanParty.id]: 15 },
          nonpartisan: 5,
        },
      },
    ],
  }).returns(save.promise);
  await userEvent.click(screen.getButton('Save'));

  const otherPath = `/elections/${electionId}/precincts`;
  act(() => history.push(otherPath));
  expect(screen.queryButton('Save')).toBeNull();
  await act(async () => {
    save.resolve(ok());
    (await save.promise).unsafeUnwrap();
  });

  expect(history.location.pathname).toEqual(otherPath);
});

test('cancel discards edits', async () => {
  const history = renderEditor();

  await userEvent.click(await screen.findButton('Edit Registered Voters'));
  await setCell('Precinct 1', 'Democratic', '99');
  await userEvent.click(screen.getButton('Cancel'));

  expect(history.location.pathname).toEqual(viewPath);
  expect(getCell('Precinct 1', 'Democratic')).toHaveValue(10);
  expect(getTotal('precinct-1')).toEqual('30');
});

test('shows an error when the counts include a party not in the election', async () => {
  const history = renderEditor();

  await userEvent.click(await screen.findButton('Edit Registered Voters'));
  await setCell('Precinct 1', 'Democratic', '12');
  expectUpdate({
    electionId,
    precincts: [
      {
        precinctId: 'precinct-1',
        registeredVoterCounts: {
          total: 32,
          byParty: { [democraticParty.id]: 12, [republicanParty.id]: 15 },
          nonpartisan: 5,
        },
      },
    ],
  }).resolves(err('invalid-registered-voter-count-party'));
  await userEvent.click(screen.getButton('Save'));

  await screen.findByText(
    /Registered voter counts may only include parties in this election/
  );
  expect(history.location.pathname).toEqual(editPath);

  await userEvent.click(screen.getButton('Cancel'));
  expect(
    screen.queryByText(
      /Registered voter counts may only include parties in this election/
    )
  ).toBeNull();
});

test('cannot be edited when locked', async () => {
  renderEditor({ props: { isLocked: true } });

  await screen.findByRole('columnheader', { name: 'Democratic' });
  expect(screen.queryButton('Edit Registered Voters')).toBeNull();
  expect(getCell('Precinct 1', 'Democratic')).toBeDisabled();
});

test('cannot be edited without precincts', async () => {
  renderEditor({ savedPrecincts: [], counts: {} });

  await screen.findByText(
    "You haven't added any precincts to this election yet."
  );
  expect(screen.getButton('Edit Registered Voters')).toBeDisabled();
});

test('a combined primary has a column for every party and no nonpartisan count without its feature', async () => {
  renderEditor({
    info: { ...electionInfo, primaryType: 'combined' },
    stateFeatures: { REGISTERED_VOTER_COUNTS_BY_PARTY: true },
  });

  await screen.findByRole('columnheader', { name: 'Libertarian' });
  expect(
    screen.getAllByRole('columnheader').map((header) => header.textContent)
  ).toEqual(['Precinct', 'Democratic', 'Republican', 'Libertarian', 'Total']);

  await userEvent.click(screen.getButton('Edit Registered Voters'));
  await setCell('Precinct 3', 'Libertarian', '4');
  const precinct3Count: RegisteredVoterCount = {
    total: 4,
    byParty: {
      [democraticParty.id]: 0,
      [republicanParty.id]: 0,
      [libertarianParty.id]: 4,
    },
  };
  expectUpdate({
    electionId,
    precincts: [
      { precinctId: 'precinct-3', registeredVoterCounts: precinct3Count },
    ],
  }).resolves(ok());
  apiMock.getRegisteredVoterCounts
    .expectCallWith({ electionId })
    .resolves({ ...savedCounts, 'precinct-3': precinct3Count });
  await userEvent.click(screen.getButton('Save'));

  await screen.findButton('Edit Registered Voters');
  expect(getCell('Precinct 3', 'Libertarian')).toHaveValue(4);
});

test('a general election has an editable total for each precinct and split', async () => {
  renderEditor({
    info: { ...electionInfo, type: 'general', primaryType: null },
  });

  await screen.findByRole('columnheader', { name: 'Total' });
  expect(
    screen.getAllByRole('columnheader').map((header) => header.textContent)
  ).toEqual(['Precinct', 'Total']);
  expect(screen.queryByTestId('precinct-1-total')).toBeNull();
  expect(getCell('Precinct 1', 'Total')).toHaveValue(30);
  expect(getCell('Split 2A', 'Total')).toHaveValue(20);
  expect(getCell('Split 2B', 'Total')).toHaveValue(7);
  expect(getCell('Precinct 3', 'Total')).toHaveValue(null);
  expect(getCell('Precinct 1', 'Total')).toBeDisabled();

  await userEvent.click(screen.getButton('Edit Registered Voters'));
  await setCell('Precinct 1', 'Total', '40');
  await setCell('Split 2B', 'Total', '');
  await setCell('Precinct 3', 'Total', '1200');

  expectUpdate({
    electionId,
    precincts: [
      { precinctId: 'precinct-1', registeredVoterCounts: { total: 40 } },
      {
        precinctId: 'precinct-2',
        registeredVoterCounts: {
          splits: {
            'split-2a': {
              total: 20,
              byParty: { [democraticParty.id]: 5, [republicanParty.id]: 10 },
              nonpartisan: 5,
            },
          },
        },
      },
      { precinctId: 'precinct-3', registeredVoterCounts: { total: 1200 } },
    ],
  }).resolves(ok());
  apiMock.getRegisteredVoterCounts
    .expectCallWith({ electionId })
    .resolves(savedCounts);
  await userEvent.click(screen.getButton('Save'));

  await screen.findButton('Edit Registered Voters');
});

test('a primary in a state that does not count by party has an editable total', async () => {
  renderEditor({ stateFeatures: {} });

  await screen.findByRole('columnheader', { name: 'Total' });
  expect(
    screen.getAllByRole('columnheader').map((header) => header.textContent)
  ).toEqual(['Precinct', 'Total']);
  expect(getCell('Precinct 1', 'Total')).toHaveValue(30);
});

describe('hasRegisteredVoterCountsByParty', () => {
  test('only for primaries in states that count by party', () => {
    expect(
      hasRegisteredVoterCountsByParty({ type: 'primary' }, features)
    ).toEqual(true);
    expect(
      hasRegisteredVoterCountsByParty({ type: 'general' }, features)
    ).toEqual(false);
    expect(hasRegisteredVoterCountsByParty({ type: 'primary' }, {})).toEqual(
      false
    );
    expect(
      hasRegisteredVoterCountsByParty(
        { type: 'primary' },
        { ...features, DISABLE_REGISTERED_VOTER_COUNTS: true }
      )
    ).toEqual(false);
  });
});
