import { expect, test, vi } from 'vitest';
import { sleep } from '@votingworks/basics';
import { userEvent } from '@testing-library/user-event';
import {
  render,
  screen,
  waitFor,
  within,
} from '../test/react_testing_library.tsx';

import {
  MIN_TIME_TO_UNCONFIGURE_MACHINE_MS,
  UnconfigureMachineButton,
} from './unconfigure_machine_button.tsx';

vi.mock(import('@votingworks/basics'), async (importActual) => ({
  ...(await importActual()),
  sleep: vi.fn(),
}));

test('UnconfigureMachineButton interactions', async () => {
  const unconfigureMachine = vi.fn();
  render(<UnconfigureMachineButton unconfigureMachine={unconfigureMachine} />);

  // Cancel the first time
  await userEvent.click(
    screen.getByRole('button', { name: 'Unconfigure Machine' })
  );
  let modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', {
    name: 'Unconfigure Machine',
  });
  await userEvent.click(within(modal).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(modal).not.toBeInTheDocument());

  // Proceed the second time
  await userEvent.click(
    screen.getByRole('button', { name: 'Unconfigure Machine' })
  );
  modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', {
    name: 'Unconfigure Machine',
  });
  await userEvent.click(
    within(modal).getByRole('button', {
      name: 'Delete All Election Data',
    })
  );
  await within(modal).findByText('Unconfiguring Machine');
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  );

  expect(unconfigureMachine).toHaveBeenCalledTimes(1);
  expect(sleep).toHaveBeenCalledTimes(1);
  const sleepTime = vi.mocked(sleep).mock.calls[0]![0];
  expect(sleepTime).toBeGreaterThan(0);
  expect(sleepTime).toBeLessThan(MIN_TIME_TO_UNCONFIGURE_MACHINE_MS);
});

test('UnconfigureMachineButton does not sleep when not necessary', async () => {
  const bufferTimeMs = 100;
  const unconfigureMachine = vi.fn(async () => {
    // eslint-disable-next-line vx/no-manual-sleep -- intentionally bypassing the mocked sleep
    await new Promise<void>((resolve) => {
      setTimeout(resolve, MIN_TIME_TO_UNCONFIGURE_MACHINE_MS + bufferTimeMs);
    });
  });
  render(<UnconfigureMachineButton unconfigureMachine={unconfigureMachine} />);

  await userEvent.click(
    screen.getByRole('button', { name: 'Unconfigure Machine' })
  );
  const modal = await screen.findByRole('alertdialog');
  await userEvent.click(
    within(modal).getByRole('button', {
      name: 'Delete All Election Data',
    })
  );
  await waitFor(
    () => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument(),
    { timeout: MIN_TIME_TO_UNCONFIGURE_MACHINE_MS + bufferTimeMs * 2 }
  );

  expect(unconfigureMachine).toHaveBeenCalledTimes(1);
  expect(sleep).toHaveBeenCalledTimes(0);
});

test('UnconfigureMachineButton is disabled when the disabled prop is set', () => {
  render(<UnconfigureMachineButton unconfigureMachine={vi.fn()} disabled />);

  expect(
    screen.getByRole('button', { name: 'Unconfigure Machine' })
  ).toBeDisabled();
});
