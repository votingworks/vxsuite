import type { Contest, District, Party } from '@votingworks/types';
import { afterEach, expect, test, vi } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from 'history';
import { Router, Route, useHistory, useParams } from 'react-router-dom';
import { assert, typedAs } from '@votingworks/basics';
import { userEvent } from '@testing-library/user-event';
import {
  createMockApiClient,
  type MockApiClient,
  provideApi,
} from '../test/api_helpers.tsx';
import {
  ContestList,
  type ContestListProps,
  type ReorderParams,
} from './contest_list.tsx';
import { render, screen, within } from '../test/react_testing_library.ts';

const district1: District = { id: 'district1', name: 'District 1' };
const district2: District = { id: 'district2', name: 'District 2' };

const party1: Party = {
  id: 'party-1',
  abbrev: '1',
  fullName: 'Party 1',
  name: 'P1',
};

const party2: Party = {
  id: 'party-2',
  abbrev: '2',
  fullName: 'Party 2',
  name: 'P2',
};

const candidateContest1 = typedAs<Partial<Contest>>({
  id: 'candidateContest1',
  title: 'Candidate Contest 1',
  districtId: district1.id,
  type: 'candidate',
}) as Contest;

const candidateContest2 = typedAs<Partial<Contest>>({
  id: 'candidateContest2',
  title: 'Candidate Contest 2',
  districtId: district2.id,
  type: 'candidate',
}) as Contest;

const yesNoContest1 = typedAs<Partial<Contest>>({
  id: 'yesNoContest1',
  title: 'YesNo Contest 1',
  districtId: district1.id,
  type: 'yesno',
}) as Contest;

const yesNoContest2 = typedAs<Partial<Contest>>({
  id: 'yesNoContest2',
  title: 'YesNo Contest Contest 2',
  districtId: district2.id,
  type: 'yesno',
}) as Contest;

const straightPartyContest = typedAs<Partial<Contest>>({
  id: 'straightPartyContest',
  title: 'Straight Party Ticket',
  districtId: district1.id,
  type: 'straight-party',
}) as Contest;

const electionId = 'election1';
const rootPath = `/elections/${electionId}/contests`;

function viewPath(contestId: string): string {
  return `${rootPath}/${contestId}`;
}
let mockApi: MockApiClient | undefined;

afterEach(() => {
  mockApi?.assertComplete();
});

test('renders labelled candidate and ballot measure sublists', async () => {
  mockApi = newMockApi({ districts: [district1, district2] });
  const candidateContests = [candidateContest1, candidateContest2];
  const yesNoContests = [yesNoContest1, yesNoContest2];

  renderList(mockApi, newHistory(), {
    contests: [...candidateContests, ...yesNoContests],
    reorder: vi.fn(),
    reordering: false,
  });

  await screen.findAllByText(district1.name);
  mockApi.assertComplete();

  const list = screen.getByRole('listbox').children;
  expect(list).toHaveLength(4);

  expect(list.item(0)).toEqual(getHeading('Candidate Contests'));
  expect(getSublist(list.item(1))).toEqual([
    getOption(candidateContest1, district1),
    getOption(candidateContest2, district2),
  ]);

  expect(list.item(2)).toEqual(getHeading('Ballot Measures'));
  expect(getSublist(list.item(3))).toEqual([
    getOption(yesNoContest1, district1),
    getOption(yesNoContest2, district2),
  ]);
});

test('renders primary election contest parties, when available', async () => {
  mockApi = newMockApi({
    districts: [district1, district2],
    parties: [party1, party2],
  });

  const party1Contest = withParty(candidateContest1, party1);
  const party2Contest = withParty(candidateContest2, party2);

  const candidateContests = [party1Contest, party2Contest];
  const yesNoContests = [yesNoContest1, yesNoContest2];

  renderList(mockApi, newHistory(), {
    contests: [...candidateContests, ...yesNoContests],
    reorder: vi.fn(),
    reordering: false,
  });

  await screen.findAllByText(district1.name);
  mockApi.assertComplete();

  const list = screen.getByRole('listbox').children;
  expect(list).toHaveLength(4);

  expect(list.item(0)).toEqual(getHeading('Candidate Contests'));
  expect(getSublist(list.item(1))).toEqual([
    getOption(party1Contest, district1, { party: party1 }),
    getOption(party2Contest, district2, { party: party2 }),
  ]);

  expect(list.item(2)).toEqual(getHeading('Ballot Measures'));
  expect(getSublist(list.item(3))).toEqual([
    getOption(yesNoContest1, district1),
    getOption(yesNoContest2, district2),
  ]);
});

test('renders straight party sublist if straight party contest is present', async () => {
  mockApi = newMockApi({ districts: [district1, district2] });

  renderList(mockApi, newHistory(), {
    contests: [
      straightPartyContest,
      candidateContest1,
      candidateContest2,
      yesNoContest1,
      yesNoContest2,
    ],
    reorder: vi.fn(),
    reordering: false,
  });

  await screen.findAllByText(district1.name);
  mockApi.assertComplete();

  const list = screen.getByRole('listbox').children;
  expect(list).toHaveLength(6);

  expect(list.item(0)).toEqual(getHeading('Straight Party'));
  expect(getSublist(list.item(1))).toEqual([
    getOption(straightPartyContest, district1),
  ]);

  expect(list.item(2)).toEqual(getHeading('Candidate Contests'));
  expect(getSublist(list.item(3))).toEqual([
    getOption(candidateContest1, district1),
    getOption(candidateContest2, district2),
  ]);

  expect(list.item(4)).toEqual(getHeading('Ballot Measures'));
  expect(getSublist(list.item(5))).toEqual([
    getOption(yesNoContest1, district1),
    getOption(yesNoContest2, district2),
  ]);
});

test('navigates on select', async () => {
  mockApi = newMockApi({ districts: [district1, district2] });
  const candidateContests = [candidateContest1, candidateContest2];
  const yesNoContests = [yesNoContest1, yesNoContest2];
  const history = newHistory();

  renderList(mockApi, history, {
    contests: [...candidateContests, ...yesNoContests],
    reorder: vi.fn(),
    reordering: false,
  });

  await screen.findAllByText(district1.name);
  mockApi.assertComplete();

  expect(
    screen.queryByRole('option', { selected: true })
  ).not.toBeInTheDocument();

  await userEvent.click(getOption(yesNoContest2, district2));
  getOption(yesNoContest2, district2, { selected: true });
  expect(history.location.pathname).toEqual(viewPath(yesNoContest2.id));

  await userEvent.click(getOption(candidateContest1, district1));
  getOption(candidateContest1, district1, { selected: true });
  getOption(yesNoContest2, district2, { selected: false });
  expect(history.location.pathname).toEqual(viewPath(candidateContest1.id));
});

test('omits ballot measure section if empty', async () => {
  mockApi = newMockApi({ districts: [district2, district1] });
  const candidateContests = [candidateContest1, candidateContest2];

  renderList(mockApi, newHistory(), {
    contests: candidateContests,
    reorder: vi.fn(),
    reordering: false,
  });

  await screen.findAllByText(district1.name);
  mockApi.assertComplete();

  const list = screen.getByRole('listbox').children;
  expect(list).toHaveLength(2);

  expect(list.item(0)).toEqual(getHeading('Candidate Contests'));
  expect(getSublist(list.item(1))).toEqual([
    getOption(candidateContest1, district1),
    getOption(candidateContest2, district2),
  ]);
});

test('omits candidate section if empty', async () => {
  mockApi = newMockApi({ districts: [district1, district2] });
  const yesNoContests = [yesNoContest2, yesNoContest1];

  renderList(mockApi, newHistory(), {
    contests: yesNoContests,
    reorder: vi.fn(),
    reordering: false,
  });

  await screen.findAllByText(district1.name);
  mockApi.assertComplete();

  const list = screen.getByRole('listbox').children;
  expect(list).toHaveLength(2);

  expect(list.item(0)).toEqual(getHeading('Ballot Measures'));
  expect(getSublist(list.item(1))).toEqual([
    getOption(yesNoContest2, district2),
    getOption(yesNoContest1, district1),
  ]);
});

test('omits reordering when not enabled', async () => {
  mockApi = newMockApi({ districts: [district2] });
  const candidateContests = [candidateContest2];

  const reorder = vi.fn();

  renderList(mockApi, newHistory(), {
    contests: candidateContests,
    reorder,
    reordering: false,
  });

  await screen.findAllByText(district2.name);
  mockApi.assertComplete();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(reorder).not.toHaveBeenCalled();
});

test('supports reordering', async () => {
  mockApi = newMockApi({ districts: [district1, district2] });
  const candidateContests = [candidateContest1, candidateContest2];
  const yesNoContests = [yesNoContest1, yesNoContest2];

  const reorder = vi.fn();

  renderList(mockApi, newHistory(), {
    contests: [...candidateContests, ...yesNoContests],
    reorder,
    reordering: true,
  });

  await screen.findAllByText(district2.name);
  mockApi.assertComplete();

  expect(
    screen.getButton(`Move Up: ${candidateContest1.title}`)
  ).toBeDisabled();
  expect(screen.getButton(`Move Up: ${yesNoContest1.title}`)).toBeDisabled();

  expect(
    screen.getButton(`Move Down: ${candidateContest2.title}`)
  ).toBeDisabled();
  expect(screen.getButton(`Move Down: ${yesNoContest2.title}`)).toBeDisabled();

  await userEvent.click(screen.getButton(`Move Up: ${yesNoContest2.title}`));
  await userEvent.click(
    screen.getButton(`Move Down: ${candidateContest1.title}`)
  );

  expect(reorder.mock.calls).toEqual<Array<[ReorderParams]>>([
    [{ id: yesNoContest2.id, direction: -1 }],
    [{ id: candidateContest1.id, direction: 1 }],
  ]);

  // List ordering should be unchanged, as it's controlled by the parent:

  const list = screen.getByRole('listbox').children;
  expect(list).toHaveLength(4);

  expect(list.item(0)).toEqual(getHeading('Candidate Contests'));
  expect(getSublist(list.item(1))).toEqual([
    getOption(candidateContest1, district1),
    getOption(candidateContest2, district2),
  ]);

  expect(list.item(2)).toEqual(getHeading('Ballot Measures'));
  expect(getSublist(list.item(3))).toEqual([
    getOption(yesNoContest1, district1),
    getOption(yesNoContest2, district2),
  ]);
});

function getHeading(name: string) {
  return screen.getByRole('heading', { name });
}

function getOption(
  contest: Contest,
  district: District,
  opts: { party?: Party; selected?: boolean } = {}
) {
  const name: string[] = [];
  if (opts.party) name.push(opts.party.fullName);
  name.push(district.name, contest.title);

  return screen.getByRole('option', { ...opts, name: name.join(' ') });
}

function getSublist(container: Element | null) {
  assert(container instanceof HTMLElement);
  return within(container).getAllByRole('option');
}

function newHistory(initialRoute?: string) {
  return createMemoryHistory({
    initialEntries: [initialRoute || rootPath],
  });
}

function newMockApi(p: { districts: District[]; parties?: Party[] }) {
  mockApi = createMockApiClient();
  mockApi.listDistricts.expectCallWith({ electionId }).resolves(p.districts);
  mockApi.listParties.expectCallWith({ electionId }).resolves(p.parties || []);

  return mockApi;
}

type RenderListProps = Pick<
  ContestListProps,
  'contests' | 'reorder' | 'reordering'
>;

function ContestListWithRoutes(props: RenderListProps) {
  const { contestId } = useParams<{ contestId?: string }>();
  const history = useHistory();
  return (
    <ContestList
      {...props}
      electionId={electionId}
      onSelect={(id) => history.push(viewPath(id))}
      selectedId={contestId}
    />
  );
}

function renderList(
  api: MockApiClient,
  history: MemoryHistory,
  props: RenderListProps
) {
  return render(
    provideApi(
      api,
      <Router history={history}>
        <Route exact path={viewPath(':contestId')}>
          <ContestListWithRoutes {...props} />
        </Route>
        <Route exact path={rootPath}>
          <ContestListWithRoutes {...props} />
        </Route>
      </Router>
    )
  );
}

function withParty(contest: Contest, party: Party) {
  assert(contest.type === 'candidate');
  return { ...contest, partyId: party.id };
}
