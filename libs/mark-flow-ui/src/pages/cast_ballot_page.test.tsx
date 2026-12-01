import { userEvent } from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { render, screen } from '../../test/react_testing_library.tsx';
import { CastBallotPage } from './cast_ballot_page.tsx';

it('renders CastBallotPage', () => {
  render(<CastBallotPage hidePostVotingInstructions={vi.fn()} />);

  screen.getByRole('heading', { name: /almost done/i });
  screen.getByText(/verify your ballot/i);
  screen.getByText(/scan your ballot/i);
});

it('focuses instructions when left arrow is pressed', async () => {
  render(<CastBallotPage hidePostVotingInstructions={vi.fn()} />);

  const heading = screen.getByRole('heading', { name: /almost done/i });
  const instructionsContainer = heading.closest('div[tabindex="-1"]');

  await userEvent.keyboard('{ArrowLeft}');

  expect(instructionsContainer).toHaveFocus();
});
