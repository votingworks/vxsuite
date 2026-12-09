import { beforeEach, expect, test, vi } from 'vitest';
import { electionTwoPartyPrimaryFixtures } from '@votingworks/fixtures';
import { primaryBallotSubtitle } from '@votingworks/ui';
import { expectToHaveBeenCalledWith } from '@votingworks/test-utils/expect';
import { render, screen } from '../../test/react_testing_library.tsx';
import { StartPage } from './start_page.tsx';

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

test('omits primary ballot subtitle when not applicable', () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();
  const ballotStyle = election.ballotStyles[0]!;

  mockPrimaryBallotSubtitle.mockReturnValue(null);

  render(
    <StartPage
      contests={[]}
      introAudioText={null}
      onStart={() => {}}
      electionDefinition={{ ballotHash: 'unused', election }}
      ballotStyleId={ballotStyle.id}
      precinctId={ballotStyle.precincts[0]}
    />
  );

  screen.getByText(election.title);
  expectToHaveBeenCalledWith(mockPrimaryBallotSubtitle, election, ballotStyle);

  for (const label of [
    ...election.parties.map((p) => p.fullName),
    'nonpartisan',
  ]) {
    expect(screen.queryByText(label, { exact: false })).not.toBeInTheDocument();
  }
});

test('shows primary ballot subtitle when applicable', () => {
  const election = electionTwoPartyPrimaryFixtures.readElection();
  const ballotStyle = election.ballotStyles[0]!;

  mockPrimaryBallotSubtitle.mockReturnValue(<span>Mock Primary Subtitle</span>);

  render(
    <StartPage
      contests={[]}
      introAudioText={null}
      onStart={() => {}}
      electionDefinition={{ ballotHash: 'unused', election }}
      ballotStyleId={ballotStyle.id}
      precinctId={ballotStyle.precincts[0]}
    />
  );

  screen.getByText(election.title);
  screen.getByRole('heading', { name: 'Mock Primary Subtitle' });
  expectToHaveBeenCalledWith(mockPrimaryBallotSubtitle, election, ballotStyle);
});
