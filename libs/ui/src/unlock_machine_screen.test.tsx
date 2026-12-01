import { beforeEach, expect, test, vi } from 'vitest';
import { DateTime } from 'luxon';
import {
  mockSystemAdministratorUser,
  hasTextAcrossElements,
} from '@votingworks/test-utils';
import type { DippedSmartCardAuth } from '@votingworks/types';
import { userEvent } from '@testing-library/user-event';

import {
  act,
  render,
  screen,
  waitFor,
} from '../test/react_testing_library.tsx';
import { UnlockMachineScreen } from './unlock_machine_screen.tsx';
import { PinLength } from './utils/pin_length.ts';

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date('2000-01-01T00:00:00'),
  });
});

const checkingPinAuthStatus: DippedSmartCardAuth.CheckingPin = {
  status: 'checking_pin',
  user: mockSystemAdministratorUser(),
};

test('PIN submission', async () => {
  const checkPin = vi.fn();
  render(
    <UnlockMachineScreen auth={checkingPinAuthStatus} checkPin={checkPin} />
  );

  screen.getByText('- - - - - -');

  await userEvent.click(screen.getButton('0'));
  screen.getByText('• - - - - -');

  await userEvent.click(screen.getButton('clear'));
  screen.getByText('- - - - - -');

  await userEvent.click(screen.getButton('0'));
  screen.getByText('• - - - - -');

  await userEvent.click(screen.getButton('1'));
  screen.getByText('• • - - - -');

  await userEvent.click(screen.getButton('2'));
  screen.getByText('• • • - - -');

  await userEvent.click(screen.getButton('3'));
  screen.getByText('• • • • - -');

  await userEvent.click(screen.getButton('4'));
  screen.getByText('• • • • • -');

  await userEvent.click(screen.getButton('backspace'));
  screen.getByText('• • • • - -');

  await userEvent.click(screen.getButton('4'));
  screen.getByText('• • • • • -');

  await userEvent.click(screen.getButton('5'));
  await waitFor(() => expect(checkPin).toHaveBeenNthCalledWith(1, '012345'));
  await screen.findByText('- - - - - -');
});

test('Incorrect PIN', () => {
  const checkPin = vi.fn();
  render(
    <UnlockMachineScreen
      auth={{
        ...checkingPinAuthStatus,
        wrongPinEnteredAt: new Date(),
      }}
      checkPin={checkPin}
    />
  );

  screen.getByText('Incorrect PIN. Please try again.');
});

test.each<{
  description: string;
  isWrongPinEnteredAtSet: boolean;
  expectedPromptAfterLockoutEnds: string;
}>([
  {
    description: 'card locked after incorrect PIN attempt',
    isWrongPinEnteredAtSet: true,
    expectedPromptAfterLockoutEnds: 'Incorrect PIN. Please try again.',
  },
  {
    description: 'card already locked',
    isWrongPinEnteredAtSet: false,
    expectedPromptAfterLockoutEnds: 'Enter Card PIN',
  },
])(
  'Lockout - $description',
  async ({ isWrongPinEnteredAtSet, expectedPromptAfterLockoutEnds }) => {
    const checkPin = vi.fn();
    render(
      <UnlockMachineScreen
        auth={{
          ...checkingPinAuthStatus,
          lockedOutUntil: DateTime.now().plus({ seconds: 60 }).toJSDate(),
          wrongPinEnteredAt: isWrongPinEnteredAtSet ? new Date() : undefined,
        }}
        checkPin={checkPin}
      />
    );

    screen.getByText(
      hasTextAcrossElements(/Card locked. Please try again in 01m 00s$/)
    );
    screen.getByText('- - - - - -');

    // Ensure number pad entry is ignored
    await userEvent.click(screen.getButton('0'));
    screen.getByText('- - - - - -');

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    screen.getByText(
      hasTextAcrossElements(/Card locked. Please try again in 00m 59s$/)
    );

    act(() => {
      vi.advanceTimersByTime(59 * 1000);
    });
    screen.getByText(expectedPromptAfterLockoutEnds);
  }
);

test('Error checking PIN', () => {
  const checkPin = vi.fn();
  render(
    <UnlockMachineScreen
      auth={{
        ...checkingPinAuthStatus,
        error: true,
        wrongPinEnteredAt: new Date(),
      }}
      checkPin={checkPin}
    />
  );

  screen.getByText('Error checking PIN. Please try again.');
});

test('variable-length PIN', async () => {
  const checkPin = vi.fn();
  render(
    <UnlockMachineScreen
      auth={{
        ...checkingPinAuthStatus,
        wrongPinEnteredAt: new Date(),
      }}
      checkPin={checkPin}
      pinLength={PinLength.range(4, 6)}
    />
  );

  // enter 4 digits
  await userEvent.click(screen.getButton('0'));
  await userEvent.click(screen.getButton('1'));
  await userEvent.click(screen.getButton('2'));
  await userEvent.click(screen.getButton('3'));
  expect(checkPin).not.toHaveBeenCalled();

  // press Enter
  await userEvent.click(screen.getButton('Enter'));
  await waitFor(() => expect(checkPin).toHaveBeenCalledTimes(1));
});
