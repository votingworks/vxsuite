import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { ok } from '@votingworks/basics';
import { mockUsbDriveStatus } from '@votingworks/ui';
import { screen } from '../../test/react_testing_library.tsx';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import { SystemAdministratorSettingsScreen } from './system_administrator_settings_screen.tsx';
import { createApiMock, type ApiMock } from '../../test/api.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
  apiMock.setStatus();
  apiMock.expectGetUsbPortStatus();
});

afterEach(() => {
  apiMock.assertComplete();
});

test('System Admin screen', async () => {
  renderInAppContext(
    <SystemAdministratorSettingsScreen isBatchOpen={false} />,
    {
      apiMock,
    }
  );
  screen.getByRole('heading', { name: 'Settings' });

  screen.getByRole('heading', { name: 'Election' });
  await userEvent.click(screen.getButton('Unconfigure Machine'));
  await screen.findByRole('heading', { name: 'Unconfigure Machine' });
  await userEvent.click(screen.getButton('Cancel'));

  screen.getByRole('heading', { name: 'Logs' });
  screen.getButton('Save Logs');

  screen.getByRole('heading', { name: 'Date and Time' });
  await userEvent.click(screen.getButton('Set Date and Time'));
  await screen.findByRole('heading', { name: 'Set Date and Time' });
});

test('disables unconfiguring while a batch is open', () => {
  renderInAppContext(<SystemAdministratorSettingsScreen isBatchOpen />, {
    apiMock,
  });

  expect(screen.getButton('Unconfigure Machine')).toBeDisabled();
  screen.getByText(
    'You cannot unconfigure this machine while a batch is in progress.'
  );
});

test('Exporting logs', async () => {
  renderInAppContext(
    <SystemAdministratorSettingsScreen isBatchOpen={false} />,
    {
      apiMock,
      usbDriveStatus: mockUsbDriveStatus('mounted'),
    }
  );

  apiMock.apiClient.exportLogsToUsb
    .expectCallWith({ format: 'vxf' })
    .resolves(ok());

  // Log saving is tested fully in src/components/export_logs_modal.test.tsx
  await userEvent.click(screen.getButton('Save Logs'));
  await screen.findByText('Select a log format:');
  await userEvent.click(screen.getButton('Save'));
  await userEvent.click(await screen.findButton('Close'));
  await vi.waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  );
});
