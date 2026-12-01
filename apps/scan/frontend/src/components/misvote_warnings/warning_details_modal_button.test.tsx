import { afterEach, expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { within } from '@testing-library/react';
import { assert } from '@votingworks/basics';
import { FOCUSABLE_AUDIO_CLASS_NAME } from '@votingworks/ui';
import { render, screen } from '../../../test/react_testing_library.tsx';
import { WarningDetails } from './warning_details.tsx';
import { generateContests } from './test_utils.test.ts';
import { WarningDetailsModalButton } from './warning_details_modal_button.tsx';

vi.mock('./warning_details', async () => ({
  ...(await vi.importActual('./warning_details')),
  WarningDetails: vi.fn(),
}));

afterEach(() => {
  vi.resetAllMocks();
});

test('renders modal on button press', async () => {
  vi.mocked(WarningDetails).mockImplementation(() => (
    <div data-testid="mockWarningDetails" />
  ));

  const contests = generateContests(7);
  const blankContests = contests.slice(0, 3);
  const partiallyVotedContests = contests.slice(3, 5);
  const overvoteContests = contests.slice(5, 6);
  const marginalMarkContests = contests.slice(6);

  render(
    <WarningDetailsModalButton
      blankContests={blankContests}
      marginalMarkContests={marginalMarkContests}
      overvoteContests={overvoteContests}
      partiallyVotedContests={partiallyVotedContests}
    />
  );
  expect(screen.queryByTestId('mockWarningDetails')).not.toBeInTheDocument();

  await userEvent.click(screen.getButton(/view contests/i));

  screen.getByTestId('mockWarningDetails');
  expect(vi.mocked(WarningDetails)).toBeCalledWith(
    {
      blankContests,
      marginalMarkContests,
      overvoteContests,
      partiallyVotedContests,
    },
    {}
  );
});

test('renders modal with focusable audio content', async () => {
  vi.mocked(WarningDetails).mockImplementation(() => (
    <div data-testid="mockWarningDetails" />
  ));

  render(
    <WarningDetailsModalButton
      blankContests={[]}
      marginalMarkContests={[]}
      overvoteContests={[]}
      partiallyVotedContests={[]}
    />
  );

  await userEvent.click(screen.getButton(/view contests/i));

  const focusableAudioEl = document.getElementsByClassName(
    FOCUSABLE_AUDIO_CLASS_NAME
  )?.[0];
  assert(focusableAudioEl instanceof HTMLElement);
  within(focusableAudioEl).getByTestId('mockWarningDetails');
});

test('closes modal', async () => {
  vi.mocked(WarningDetails).mockImplementation(() => (
    <div data-testid="mockWarningDetails" />
  ));

  render(
    <WarningDetailsModalButton
      blankContests={[]}
      marginalMarkContests={[]}
      overvoteContests={[]}
      partiallyVotedContests={[]}
    />
  );
  expect(screen.queryByTestId('mockWarningDetails')).not.toBeInTheDocument();

  await userEvent.click(screen.getButton(/view contests/i));
  screen.getByTestId('mockWarningDetails');

  await userEvent.click(screen.getButton(/close/i));
  expect(screen.queryByTestId('mockWarningDetails')).not.toBeInTheDocument();
});
