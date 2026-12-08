import { describe, expect, test } from 'vitest';
import {
  type BallotStyle,
  type Candidate,
  type Election,
  ElectionStringKey,
  type Parties,
  type Party,
  type PollingPlace,
} from '@votingworks/types';
import {
  CandidatePartyList,
  PollingPlaceName,
  primaryBallotLabel,
  primaryBallotSubtitle,
} from './utils.tsx';
import { newTestContext } from '../../test/test_context.tsx';
import { H1 } from '../index.ts';
import { screen } from '../../test/react_testing_library.tsx';

const ELECTION_PARTIES: Readonly<Parties> = [
  {
    abbrev: 'Lb',
    fullName: 'Liberty Party',
    id: 'party1',
    name: 'Liberty',
  },
  {
    abbrev: 'Fe',
    fullName: 'Federalist Party',
    id: 'party2',
    name: 'Federalist',
  },
];

const CANDIDATE: Readonly<Candidate> = {
  id: 'candidateX',
  name: 'Professor Xavier',
};

test('CandidatePartyList - single-party association', async () => {
  const { mockApiClient, render } = newTestContext();
  mockApiClient.getAvailableLanguages.mockResolvedValue(['es-US']);
  mockApiClient.getUiStrings.mockResolvedValue({
    partyName: {
      party1: 'Libertad',
      party2: 'Federalista',
    },
  });

  render(
    <H1>
      Parties:{' '}
      <CandidatePartyList
        candidate={{
          ...CANDIDATE,
          partyIds: [ELECTION_PARTIES[1]!.id],
        }}
        electionParties={ELECTION_PARTIES}
      />
    </H1>
  );

  await screen.findByRole('heading', { name: 'Parties: Federalista' });
});

test('CandidatePartyList - multi-party association', async () => {
  const { mockApiClient, render } = newTestContext();
  mockApiClient.getAvailableLanguages.mockResolvedValue(['es-US']);
  mockApiClient.getUiStrings.mockResolvedValue({
    partyName: {
      party1: 'Libertad',
      party2: 'Federalista',
    },
  });

  render(
    <H1>
      Parties:{' '}
      <CandidatePartyList
        candidate={{
          ...CANDIDATE,
          partyIds: [ELECTION_PARTIES[1]!.id, ELECTION_PARTIES[0]!.id],
        }}
        electionParties={ELECTION_PARTIES}
      />
    </H1>
  );

  await screen.findByRole('heading', {
    // react-testing-library seems to be interpreting a gap between the first
    // party and the comma, even though they're rendered adjacent in the
    // browser, so using a slightly more lenient regex here.
    name: /Parties: Federalista\s?, Libertad/,
  });
});

test('PollingPlaceName - with selection', async () => {
  const { mockApiClient, render } = newTestContext();
  mockApiClient.getAvailableLanguages.mockResolvedValue(['es-US']);
  mockApiClient.getUiStrings.mockResolvedValue({
    [ElectionStringKey.POLLING_PLACE_NAME]: {
      p1: 'Centro de votación 1',
      p2: 'Centro de votación 2',
    },
  });

  const election = mockElection({
    pollingPlaces: [
      mockPollingPlace({ id: 'p1', name: 'Place 1' }),
      mockPollingPlace({ id: 'p2', name: 'Place 2' }),
    ],
  });

  render(
    <H1>
      Polling Place: <PollingPlaceName election={election} id="p2" />
    </H1>
  );

  await screen.findByRole('heading', {
    name: 'Polling Place: Centro de votación 2',
  });
});

test('PollingPlaceName - no selection', async () => {
  const { mockApiClient, render } = newTestContext();
  mockApiClient.getAvailableLanguages.mockResolvedValue(['es-US']);
  mockApiClient.getUiStrings.mockResolvedValue({
    [ElectionStringKey.POLLING_PLACE_NAME]: { p1: 'Centro de votación 1' },
  });

  const election = mockElection({
    pollingPlaces: [mockPollingPlace({ id: 'p1', name: 'Place 1' })],
  });

  render(
    <H1>
      Polling Place: <PollingPlaceName election={election} id={undefined} />
    </H1>
  );

  await screen.findByRole('heading', { name: 'Polling Place:' });
});

describe('primaryBallotSubtitle() & primaryBallotLabel()', () => {
  test('general election: both return null', () => {
    const election = mockElection({ type: 'general' });
    const ballotStyle = mockBallotStyle({ partyId: undefined });

    const title = primaryBallotSubtitle(election, ballotStyle);
    const label = primaryBallotLabel(election, ballotStyle);

    expect(title).toBeNull();
    expect(label).toBeNull();
  });

  test('combined primary election: both return null', () => {
    const election = mockElection({ type: 'primary', primaryType: 'combined' });
    const ballotStyle = mockBallotStyle({ partyId: undefined });

    const title = primaryBallotSubtitle(election, ballotStyle);
    const label = primaryBallotLabel(election, ballotStyle);

    expect(title).toBeNull();
    expect(label).toBeNull();
  });

  test('inferred combined primary election: both return null', () => {
    const ballotStyle = mockBallotStyle({ partyId: undefined });
    const election = mockElection({
      type: 'primary',
      ballotStyles: [ballotStyle],
    });

    const title = primaryBallotSubtitle(election, ballotStyle);
    const label = primaryBallotLabel(election, ballotStyle);

    expect(title).toBeNull();
    expect(label).toBeNull();
  });

  test('closed primary election, partisan ballot style: party names returned', async () => {
    const { render } = newTestContext();

    const party1 = mockParty({ fullName: 'Party One', name: 'One', id: 'p1' });
    const party2 = mockParty({ fullName: 'Party Two', name: 'Two', id: 'p2' });
    const election = mockElection({
      type: 'primary',
      primaryType: 'closed',
      parties: [party1, party2],
    });

    const ballotStyle = mockBallotStyle({ partyId: 'p2' });

    render(
      <div>
        <h1>{primaryBallotSubtitle(election, ballotStyle)}</h1>
        <span>{primaryBallotLabel(election, ballotStyle)}</span>
      </div>
    );

    await screen.findByRole('heading', { name: 'Party Two' });
    screen.getByText('Two', { selector: 'span' });
  });

  test('inferred closed primary election, partisan ballot style: party names returned', async () => {
    const { render } = newTestContext();

    const party1 = mockParty({ fullName: 'Party One', name: 'One', id: 'p1' });
    const party2 = mockParty({ fullName: 'Party Two', name: 'Two', id: 'p2' });
    const ballotStyle = mockBallotStyle({ partyId: 'p2' });
    const election = mockElection({
      type: 'primary',
      ballotStyles: [ballotStyle],
      parties: [party1, party2],
    });

    render(
      <div>
        <h1>{primaryBallotSubtitle(election, ballotStyle)}</h1>
        <span>{primaryBallotLabel(election, ballotStyle)}</span>
      </div>
    );

    await screen.findByRole('heading', { name: 'Party Two' });
    screen.getByText('Two', { selector: 'span' });
  });

  test('closed primary election, nonpartisan ballot style: both return nonpartisan label', async () => {
    const { render } = newTestContext();

    const party1 = mockParty({ fullName: 'Party One', name: 'One', id: 'p1' });
    const election = mockElection({
      type: 'primary',
      primaryType: 'closed',
      parties: [party1],
    });
    const ballotStyle = mockBallotStyle({ partyId: undefined });

    render(
      <div>
        <h1>{primaryBallotSubtitle(election, ballotStyle)}</h1>
        <span>{primaryBallotLabel(election, ballotStyle)}</span>
      </div>
    );
    await screen.findByRole('heading', { name: 'Nonpartisan Contests' });
    screen.getByText('Nonpartisan', { selector: 'span' });
  });
});

function mockBallotStyle(partial: Partial<BallotStyle>): BallotStyle {
  return partial as BallotStyle;
}

function mockElection(partial: Partial<Election>): Election {
  return partial as Election;
}

function mockParty(partial: Partial<Party>): Party {
  return partial as Party;
}

function mockPollingPlace(partial: Partial<PollingPlace>): PollingPlace {
  return partial as PollingPlace;
}
