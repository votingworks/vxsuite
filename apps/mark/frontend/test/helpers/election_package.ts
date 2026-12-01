import {
  DEFAULT_SYSTEM_SETTINGS,
  type ElectionDefinition,
} from '@votingworks/types';
import { mockUsbDriveStatus } from '@votingworks/ui';
import type { VxScreen } from '@votingworks/ui/test-utils';
import { vi } from 'vitest';
import type { ApiMock } from './mock_api_client.tsx';

/**
 * Simulates inserting a USB drive, configuring the backend with an election definition,
 * and removing the USB drive.
 * @param apiMock
 * @param screen
 * @param electionDefinition The election definition to return from apiMock.
 */
export async function configureFromUsbThenRemove(
  apiMock: ApiMock,
  screen: VxScreen,
  electionDefinition: ElectionDefinition
): Promise<void> {
  // Insert USB
  apiMock.expectConfigureElectionPackageFromUsb(electionDefinition);
  apiMock.expectGetSystemSettings(DEFAULT_SYSTEM_SETTINGS);
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.setUsbDriveStatus(mockUsbDriveStatus('mounted'));
  apiMock.expectGetElectionState();

  // Remove USB after configuration is done
  await vi.waitFor(() => screen.getByText('Election Manager Menu'));

  apiMock.setUsbDriveStatus({ status: 'no_drive' });
}
