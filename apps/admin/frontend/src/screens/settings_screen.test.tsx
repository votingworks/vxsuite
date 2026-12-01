import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import type { BooleanEnvironmentVariableName } from '@votingworks/utils';
import {
  mockElectionManagerUser,
  mockSessionExpiresAt,
  mockSystemAdministratorUser,
} from '@votingworks/test-utils';
import {
  type DippedSmartCardAuth,
  constructElectionKey,
} from '@votingworks/types';
import { mockUsbDriveStatus } from '@votingworks/ui';
import { ok } from '@votingworks/basics';
import { screen, within } from '../../test/react_testing_library.tsx';

import {
  eitherNeitherElectionDefinition,
  renderInAppContext,
} from '../../test/render_in_app_context.tsx';
import { SettingsScreen } from './settings_screen.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';

const featureFlagMock = vi.hoisted(() => {
  // eslint-disable-next-line global-require
  const { getFeatureFlagMock } = require('@votingworks/utils');
  return getFeatureFlagMock();
});
vi.mock('@votingworks/utils', async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date('2022-06-22T00:00:00'),
  });
  apiMock = createApiMock();
});

afterEach(() => {
  vi.useRealTimers();
  apiMock.assertComplete();
});

describe('as System Admin', () => {
  const auth: DippedSmartCardAuth.SystemAdministratorLoggedIn = {
    status: 'logged_in',
    user: mockSystemAdministratorUser(),
    sessionExpiresAt: mockSessionExpiresAt(),
    programmableCard: { status: 'no_card' },
  };

  test('Setting current date and time', async () => {
    apiMock.expectGetUsbPortStatus();
    renderInAppContext(<SettingsScreen />, { apiMock, auth });

    screen.getByRole('heading', { name: 'Date and Time' });

    // Clock setting is tested fully in libs/ui/src/set_clock.test.tsx
    await userEvent.click(
      screen.getByRole('button', { name: 'Set Date and Time' })
    );
    const modal = screen.getByRole('alertdialog');
    within(modal).getByText('Wed, Jun 22, 2022, 12:00 AM AKDT');
    await userEvent.selectOptions(
      within(modal).getByTestId('selectYear'),
      '2023'
    );
    apiMock.apiClient.setClock
      .expectCallWith({
        isoDatetime: '2023-06-22T00:00:00.000-08:00',
        ianaZone: 'America/Anchorage',
      })
      .resolves();
    apiMock.expectLogOut();
    await userEvent.click(within(modal).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
  });

  test('Exporting logs', async () => {
    apiMock.expectGetUsbPortStatus();
    renderInAppContext(<SettingsScreen />, {
      apiMock,
      auth,
      usbDriveStatus: mockUsbDriveStatus('mounted'),
    });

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
});

describe('multi-station mode', () => {
  const auth: DippedSmartCardAuth.SystemAdministratorLoggedIn = {
    status: 'logged_in',
    user: mockSystemAdministratorUser(),
    sessionExpiresAt: mockSessionExpiresAt(),
    programmableCard: { status: 'no_card' },
  };

  beforeEach(() => {
    apiMock.setMultiStationAdjudicationEnabled(true);
  });

  test('shows switch to client mode button when unconfigured', async () => {
    apiMock.expectGetUsbPortStatus();
    // The toolbar network status indicator polls network status
    apiMock.expectGetNetworkStatus();
    renderInAppContext(<SettingsScreen />, {
      apiMock,
      auth,
      electionDefinition: null,
    });
    await screen.findByRole('heading', { name: 'Machine Mode' });
    screen.getByRole('button', { name: 'Switch to Adjudication Station Mode' });
  });

  test('hides switch to client mode when election configured', async () => {
    apiMock.expectGetUsbPortStatus();
    apiMock.apiClient.getNetworkStatus
      .expectOptionalRepeatedCallsWith()
      .resolves({
        isOnline: true,
        connectedClients: [],
        connectedScanners: [],
        multipleHostsDetected: false,
      });
    renderInAppContext(<SettingsScreen />, { apiMock, auth });
    await vi.waitFor(() => {
      expect(
        apiMock.apiClient.isMultiStationAdjudicationEnabled
      ).toHaveBeenCalled();
    });
    expect(
      screen.queryByRole('button', {
        name: 'Switch to Adjudication Station Mode',
      })
    ).not.toBeInTheDocument();
  });

  test('shows restart screen after switching mode', async () => {
    apiMock.expectGetUsbPortStatus();
    apiMock.expectGetNetworkStatus();
    renderInAppContext(<SettingsScreen />, {
      apiMock,
      auth,
      electionDefinition: null,
    });
    apiMock.apiClient.setMachineMode
      .expectCallWith({ mode: 'client' })
      .resolves();
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Switch to Adjudication Station Mode',
      })
    );
    await screen.findByText(/VxAdmin switched to adjudication station mode\./);
    screen.getByText(/Restart VxAdmin to continue\./);
    screen.getByRole('button', { name: 'Restart' });
  });
});

describe('as election manager', () => {
  const auth: DippedSmartCardAuth.ElectionManagerLoggedIn = {
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(
        eitherNeitherElectionDefinition.election
      ),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  };

  test('Date and time', async () => {
    renderInAppContext(<SettingsScreen />, { apiMock, auth });
    screen.getByRole('heading', { name: 'Date and Time' });
    await userEvent.click(
      screen.getByRole('button', { name: 'Set Date and Time' })
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // Clock setting is tested fully in libs/ui/src/set_clock.test.tsx

    // Shouldn't have System-Admin-only sections
    expect(
      screen.queryByRole('heading', { name: 'Software Update' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'USB Formatting' })
    ).not.toBeInTheDocument();
  });

  test('Exporting logs', async () => {
    renderInAppContext(<SettingsScreen />, {
      apiMock,
      auth,
      usbDriveStatus: mockUsbDriveStatus('mounted'),
    });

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
});
