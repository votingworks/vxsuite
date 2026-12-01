import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';

import {
  type ApiMock,
  createApiMock,
} from '../test/helpers/mock_api_client.tsx';
import {
  render,
  screen,
  waitFor,
  within,
} from '../test/react_testing_library.tsx';
import { App } from './app.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
  });
  apiMock = createApiMock();
  apiMock.expectGetSystemSettings();
  apiMock.setDiskSpaceSummary();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

test('vendor screen', async () => {
  apiMock.expectGetMachineConfig();
  apiMock.expectGetElectionRecord(null);
  apiMock.expectGetElectionState();
  render(<App apiClient={apiMock.mockApiClient} />);

  apiMock.setAuthStatusVendorLoggedIn();
  const rebootButton = await screen.findButton('Reboot to Vendor Menu');
  const unconfigureButton = screen.getButton('Unconfigure Machine');
  screen.getByText('Remove the card to leave this screen.');

  // Unconfigure button should be disabled when no election is configured
  expect(unconfigureButton).toBeDisabled();

  apiMock.expectRebootToVendorMenu();
  await userEvent.click(rebootButton);
});

test('vendor screen unconfigure', async () => {
  const electionDefinition = readElectionGeneralDefinition();
  apiMock.expectGetMachineConfig();
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.expectGetElectionState();
  render(<App apiClient={apiMock.mockApiClient} />);

  apiMock.setAuthStatusVendorLoggedIn();
  const unconfigureButton = await screen.findButton('Unconfigure Machine');

  await userEvent.click(unconfigureButton);
  const modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', { name: 'Unconfigure Machine' });

  apiMock.expectUnconfigureMachine();
  apiMock.expectGetElectionRecord(null);
  apiMock.expectGetElectionState();
  apiMock.expectGetSystemSettings();
  apiMock.expectGetMachineConfig();
  await userEvent.click(
    within(modal).getByRole('button', { name: 'Delete All Election Data' })
  );

  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  );
});
