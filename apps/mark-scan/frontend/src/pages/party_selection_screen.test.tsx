import { expect, test, vi } from 'vitest';
import { Route } from 'react-router-dom';
import { electionCombinedBallotPrimaryFixtures } from '@votingworks/fixtures';
import { createMemoryHistory } from 'history';
import { MARK_FLOW_UI_VOTER_SCREEN_TEST_ID } from '@votingworks/mark-flow-ui';
import { userEvent } from '@testing-library/user-event';
import type { CandidateContest, VotesDict } from '@votingworks/types';
import { screen, within } from '../../test/react_testing_library.tsx';
import { render } from '../../test/test_utils.tsx';
import { PartySelectionScreen } from './party_selection_screen.tsx';

const electionDefinition =
  electionCombinedBallotPrimaryFixtures.readElectionDefinition();
const democraticGovernor = electionDefinition.election.contests.find(
  (c): c is CandidateContest => c.id === 'governor-democratic'
)!;

test('renders as voter screen with party options', () => {
  render(<Route path="/party-selection" component={PartySelectionScreen} />, {
    electionDefinition,
    route: '/party-selection',
  });

  screen.getByTestId(MARK_FLOW_UI_VOTER_SCREEN_TEST_ID);
  screen.getByRole('heading', { name: 'Choose Your Party' });
  screen.getByRole('radio', { name: 'Democratic Party' });
  screen.getByRole('radio', { name: 'Republican Party' });
  screen.getByRole('radio', { name: 'Libertarian Party' });
});

test('Next button disabled until a party is selected', () => {
  render(<Route path="/party-selection" component={PartySelectionScreen} />, {
    electionDefinition,
    route: '/party-selection',
  });

  expect(screen.getButton(/next/i)).toBeDisabled();
});

test('Next button enabled once a party is selected', () => {
  render(<Route path="/party-selection" component={PartySelectionScreen} />, {
    electionDefinition,
    route: '/party-selection',
    selectedPartyId: 'democratic-party',
  });

  expect(screen.getButton(/next/i)).toBeEnabled();
});

test('selecting a party calls selectParty with the party id', async () => {
  const selectParty = vi.fn();
  render(<Route path="/party-selection" component={PartySelectionScreen} />, {
    electionDefinition,
    route: '/party-selection',
    selectParty,
  });

  await userEvent.click(
    screen.getByRole('radio', { name: 'Republican Party' })
  );
  expect(selectParty).toHaveBeenCalledWith('republican-party');
});

test('Back button navigates to start screen', async () => {
  const history = createMemoryHistory({ initialEntries: ['/party-selection'] });
  render(<Route path="/party-selection" component={PartySelectionScreen} />, {
    electionDefinition,
    history,
    route: '/party-selection',
  });

  await userEvent.click(screen.getButton(/back/i));
  expect(history.location.pathname).toEqual('/');
});

test('Next button navigates to first contest when a party is selected', async () => {
  const history = createMemoryHistory({ initialEntries: ['/party-selection'] });
  render(<Route path="/party-selection" component={PartySelectionScreen} />, {
    electionDefinition,
    history,
    route: '/party-selection',
    selectedPartyId: 'democratic-party',
  });

  await userEvent.click(screen.getButton(/next/i));
  expect(history.location.pathname).toEqual('/contests/0');
});

test('changing party with votes cast prompts confirmation before clearing votes', async () => {
  const selectParty = vi.fn();
  const votes: VotesDict = {
    [democraticGovernor.id]: [democraticGovernor.candidates[0]!],
  };
  render(<Route path="/party-selection" component={PartySelectionScreen} />, {
    electionDefinition,
    route: '/party-selection',
    selectedPartyId: 'democratic-party',
    selectParty,
    votes,
  });

  // Tapping a different party opens the modal without changing the party yet.
  await userEvent.click(
    screen.getByRole('radio', { name: 'Republican Party' })
  );
  let modal = screen.getByRole('alertdialog');
  within(modal).getByText(/clear all of your votes/i);
  expect(selectParty).not.toHaveBeenCalled();

  // Cancel closes the modal and leaves the party unchanged.
  await userEvent.click(within(modal).getButton(/cancel/i));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(selectParty).not.toHaveBeenCalled();

  // Reopening and confirming applies the new party.
  await userEvent.click(
    screen.getByRole('radio', { name: 'Republican Party' })
  );
  modal = screen.getByRole('alertdialog');
  await userEvent.click(within(modal).getButton(/^change party/i));
  expect(selectParty).toHaveBeenCalledWith('republican-party');
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

test('changing party with no votes cast skips the confirmation modal', async () => {
  const selectParty = vi.fn();
  render(<Route path="/party-selection" component={PartySelectionScreen} />, {
    electionDefinition,
    route: '/party-selection',
    selectedPartyId: 'democratic-party',
    selectParty,
  });

  await userEvent.click(
    screen.getByRole('radio', { name: 'Republican Party' })
  );
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(selectParty).toHaveBeenCalledWith('republican-party');
});

test('entering from review shows a Review button until a vote-clearing change is confirmed', async () => {
  const selectParty = vi.fn();
  const votes: VotesDict = {
    [democraticGovernor.id]: [democraticGovernor.candidates[0]!],
  };
  const history = createMemoryHistory({
    initialEntries: ['/party-selection#review'],
  });
  render(<Route path="/party-selection" component={PartySelectionScreen} />, {
    electionDefinition,
    history,
    route: '/party-selection#review',
    selectedPartyId: 'democratic-party',
    selectParty,
    votes,
  });

  // From review: only the Review button is shown (no Back/Next).
  expect(screen.queryButton(/^back$/i)).toBeNull();
  expect(screen.queryButton(/^next$/i)).toBeNull();

  // Cancelling a vote-clearing change keeps review mode.
  await userEvent.click(
    screen.getByRole('radio', { name: 'Republican Party' })
  );
  await userEvent.click(
    within(screen.getByRole('alertdialog')).getButton(/cancel/i)
  );
  screen.getButton(/review/i);

  // Confirming the change clears votes and switches to the standard footer.
  await userEvent.click(
    screen.getByRole('radio', { name: 'Republican Party' })
  );
  await userEvent.click(
    within(screen.getByRole('alertdialog')).getButton(/^change party/i)
  );
  expect(selectParty).toHaveBeenCalledWith('republican-party');
  expect(screen.queryButton(/review/i)).toBeNull();
  screen.getButton(/^back$/i);
  screen.getButton(/^next$/i);
});
