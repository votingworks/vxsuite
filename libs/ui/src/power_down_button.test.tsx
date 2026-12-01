import { expect, test } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { screen, waitFor } from '../test/react_testing_library.tsx';
import { newTestContext } from '../test/test_context.tsx';
import { PowerDownButton } from './power_down_button.tsx';

const { mockApiClient, render } = newTestContext({
  skipUiStringsApi: true,
});

test('renders as expected.', async () => {
  render(<PowerDownButton />);

  await userEvent.click(screen.getByText('Power Down'));
  await screen.findByText(/Powering Down/);
  await waitFor(() => expect(mockApiClient.powerDown).toHaveBeenCalledTimes(1));
});
