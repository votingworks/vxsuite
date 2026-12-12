import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMemoryHistory } from 'history';
import { DEFAULT_SYSTEM_SETTINGS } from '@votingworks/types';
import type { StateFeaturesConfig } from '@votingworks/hub-backend';
import {
  type MockApiClient,
  createMockApiClient,
  jurisdiction,
  mockStateFeatures,
  mockUserFeatures,
  provideApi,
  user,
} from '../test/api_helpers.tsx';
import {
  electionInfoFromElection,
  primaryElectionRecord,
} from '../test/fixtures.ts';
import { render, screen, within } from '../test/react_testing_library.ts';
import { withRoute } from '../test/routing_helpers.tsx';
import { routes } from './routes.ts';
import { RegisteredVotersScreen } from './registered_voters_screen.tsx';

const { election } = primaryElectionRecord(jurisdiction.id);
const electionId = election.id;

let apiMock: MockApiClient;

beforeEach(() => {
  apiMock = createMockApiClient();
});

afterEach(() => {
  apiMock.assertComplete();
});

function mockScreenDependencies(
  finalizedAt: Date | null,
  stateFeatures: StateFeaturesConfig = {}
) {
  mockUserFeatures(apiMock);
  mockStateFeatures(apiMock, electionId, stateFeatures);
  apiMock.getUser.expectCallWith().resolves(user);
  apiMock.getElectionInfo
    .expectRepeatedCallsWith({ electionId })
    .resolves(electionInfoFromElection(election));
  apiMock.getSystemSettings
    .expectRepeatedCallsWith({ electionId })
    .resolves(DEFAULT_SYSTEM_SETTINGS);
  apiMock.getBallotsFinalizedAt
    .expectCallWith({ electionId })
    .resolves(finalizedAt);
  apiMock.listParties
    .expectRepeatedCallsWith({ electionId })
    .resolves(election.parties);
  apiMock.listBallotStyles
    .expectRepeatedCallsWith({ electionId })
    .resolves(election.ballotStyles);
  apiMock.listPrecincts
    .expectRepeatedCallsWith({ electionId })
    .resolves(election.precincts);
  apiMock.getRegisteredVoterCounts
    .expectRepeatedCallsWith({ electionId })
    .resolves({});
}

function renderScreen() {
  const { path } = routes.election(electionId).registeredVoters.root;
  const history = createMemoryHistory({ initialEntries: [path] });
  render(
    provideApi(
      apiMock,
      withRoute(<RegisteredVotersScreen />, {
        history,
        paramPath: routes.election(':electionId').registeredVoters.root.path,
        path,
      })
    )
  );
  return history;
}

test('shows the registered voter counts editor', async () => {
  mockScreenDependencies(null);
  renderScreen();

  await screen.findByRole('heading', { name: 'Registered Voters' });
  within(screen.getByRole('navigation')).getByRole('button', {
    name: 'Registered Voters',
  });
  await screen.findByRole('rowheader', { name: election.precincts[0]!.name });
  screen.getButton('Edit Registered Voters');
});

test('breaks out counts by party with REGISTERED_VOTER_COUNTS_BY_PARTY', async () => {
  mockScreenDependencies(null, { REGISTERED_VOTER_COUNTS_BY_PARTY: true });
  renderScreen();

  await screen.findByRole('rowheader', { name: election.precincts[0]!.name });
  const ballotStylePartyIds = new Set(
    election.ballotStyles.map((ballotStyle) => ballotStyle.partyId)
  );
  const partyNames = election.parties
    .filter((party) => ballotStylePartyIds.has(party.id))
    .map((party) => party.name);
  expect(partyNames.length).toBeGreaterThan(0);
  expect(
    screen.getAllByRole('columnheader').map((header) => header.textContent)
  ).toEqual(['Precinct', ...partyNames, 'Total']);
});

test('cannot edit once ballots are finalized', async () => {
  mockScreenDependencies(new Date());
  renderScreen();

  await screen.findByRole('rowheader', { name: election.precincts[0]!.name });
  expect(screen.queryButton('Edit Registered Voters')).toBeNull();
});

test('redirects to Election Info with DISABLE_REGISTERED_VOTER_COUNTS', async () => {
  mockStateFeatures(apiMock, electionId, {
    DISABLE_REGISTERED_VOTER_COUNTS: true,
  });
  apiMock.getBallotsFinalizedAt
    .expectOptionalRepeatedCallsWith({ electionId })
    .resolves(null);
  const history = renderScreen();

  await vi.waitFor(() =>
    expect(history.location.pathname).toEqual(
      routes.election(electionId).electionInfo.root.path
    )
  );
  expect(screen.queryByRole('table')).toBeNull();
});
