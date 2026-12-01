import { beforeEach, expect, test, vi } from 'vitest';
import { render, screen } from '../../test/react_testing_library.tsx';
import { ResetVoterSessionButton } from '../components/deactivate_voter_session_button.tsx';
import { useIsVoterAuth } from '../hooks/use_is_voter_auth.ts';
import { WaitingForBallotReinsertionBallotScreen } from './waiting_for_ballot_reinsertion_screen.tsx';

vi.mock(import('../api.ts'));
vi.mock(import('../hooks/use_is_voter_auth.ts'));
vi.mock(import('../components/deactivate_voter_session_button.tsx'));

const mockUseIsVoterAuth = vi.mocked(useIsVoterAuth);

const MOCK_REST_SESSION_BUTTON_TEST_ID = 'MockResetSessionButton';

beforeEach(() => {
  vi.mocked(ResetVoterSessionButton).mockImplementation(() => (
    <div data-testid={MOCK_REST_SESSION_BUTTON_TEST_ID} />
  ));
});

test('with voter auth', () => {
  mockUseIsVoterAuth.mockReturnValue(true);

  render(<WaitingForBallotReinsertionBallotScreen />);

  screen.getByText(/ballot removed/i);
  expect(
    screen.queryByTestId(MOCK_REST_SESSION_BUTTON_TEST_ID)
  ).not.toBeInTheDocument();
});

test('with non-voter auth', () => {
  mockUseIsVoterAuth.mockReturnValue(false);

  render(<WaitingForBallotReinsertionBallotScreen />);

  screen.getByText(/ballot removed/i);
  screen.getByTestId(MOCK_REST_SESSION_BUTTON_TEST_ID);
});
