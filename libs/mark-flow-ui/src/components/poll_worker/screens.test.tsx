import { beforeEach, describe, expect, test, vi } from 'vitest';

import { primaryBallotSubtitle } from '@votingworks/ui';
import { electionTwoPartyPrimaryFixtures } from '@votingworks/fixtures';

import { expectToHaveBeenCalledWith } from '@votingworks/test-utils/expect';
import { find } from '@votingworks/basics';
import { render } from '../../../test/react_testing_library.tsx';
import { ScreenBeginVoting, ScreenVotingInProgress } from './screens.tsx';

vi.mock(import('@votingworks/ui'), async (importActual) => {
  const actual = await importActual();
  return {
    ...actual,
    primaryBallotSubtitle: vi.fn(actual.primaryBallotSubtitle),
  };
});
const mockPrimaryBallotSubtitle = vi.mocked(primaryBallotSubtitle);

beforeEach(() => {
  vi.resetAllMocks();
});

describe('ScreenBeginVoting', () => {
  test('renders primary election ballot subtitle when applicable', () => {
    mockPrimaryBallotSubtitle.mockReturnValue(
      <span>Mock Primary Subtitle</span>
    );

    const election = electionTwoPartyPrimaryFixtures.readElection();
    const ballotStyle = election.ballotStyles[0]!;
    const precinct = find(
      election.precincts,
      (p) => p.id === ballotStyle.precincts[0]
    );

    const { container } = render(
      <ScreenBeginVoting
        election={election}
        resetVoterSessionButton={null}
        voter={{
          ballotStyleId: ballotStyle.id,
          precinctId: precinct.id,
          role: 'cardless_voter',
          sessionId: 'mock-session',
        }}
      />
    );

    expect(container).toHaveTextContent(`Precinct: ${precinct.name}`);
    expect(container).toHaveTextContent('Ballot Style: Mock Primary Subtitle');
    expectToHaveBeenCalledWith(
      mockPrimaryBallotSubtitle,
      election,
      ballotStyle
    );
  });

  test('omits primary election ballot subtitle when not applicable', () => {
    mockPrimaryBallotSubtitle.mockReturnValue(null);

    const election = electionTwoPartyPrimaryFixtures.readElection();
    const ballotStyle = election.ballotStyles[0]!;
    const precinct = find(
      election.precincts,
      (p) => p.id === ballotStyle.precincts[0]
    );

    const { container } = render(
      <ScreenBeginVoting
        election={election}
        resetVoterSessionButton={null}
        voter={{
          ballotStyleId: ballotStyle.id,
          precinctId: precinct.id,
          role: 'cardless_voter',
          sessionId: 'mock-session',
        }}
      />
    );

    expect(container).toHaveTextContent(`Ballot Style: ${precinct.name}`);
    expectToHaveBeenCalledWith(
      mockPrimaryBallotSubtitle,
      election,
      ballotStyle
    );
  });
});

describe('ScreenVotingInProgress', () => {
  test('renders primary election ballot subtitle when applicable', () => {
    mockPrimaryBallotSubtitle.mockReturnValue(
      <span>Mock Primary Subtitle</span>
    );

    const election = electionTwoPartyPrimaryFixtures.readElection();
    const ballotStyle = election.ballotStyles[0]!;
    const precinct = find(
      election.precincts,
      (p) => p.id === ballotStyle.precincts[0]
    );

    const { container } = render(
      <ScreenVotingInProgress
        election={election}
        resetVoterSessionButton={null}
        voter={{
          ballotStyleId: ballotStyle.id,
          precinctId: precinct.id,
          role: 'cardless_voter',
          sessionId: 'mock-session',
        }}
      />
    );

    expect(container).toHaveTextContent(`Precinct: ${precinct.name}`);
    expect(container).toHaveTextContent('Ballot Style: Mock Primary Subtitle');
    expectToHaveBeenCalledWith(
      mockPrimaryBallotSubtitle,
      election,
      ballotStyle
    );
  });

  test('omits primary election ballot subtitle when not applicable', () => {
    mockPrimaryBallotSubtitle.mockReturnValue(null);

    const election = electionTwoPartyPrimaryFixtures.readElection();
    const ballotStyle = election.ballotStyles[0]!;
    const precinct = find(
      election.precincts,
      (p) => p.id === ballotStyle.precincts[0]
    );

    const { container } = render(
      <ScreenVotingInProgress
        election={election}
        resetVoterSessionButton={null}
        voter={{
          ballotStyleId: ballotStyle.id,
          precinctId: precinct.id,
          role: 'cardless_voter',
          sessionId: 'mock-session',
        }}
      />
    );

    expect(container).toHaveTextContent(`Ballot Style: ${precinct.name}`);
    expectToHaveBeenCalledWith(
      mockPrimaryBallotSubtitle,
      election,
      ballotStyle
    );
  });
});
