import type { Meta } from '@storybook/react-vite' with {
  'resolution-mode': 'import',
};

import {
  UnconfiguredElectionScreen,
  type UnconfiguredElectionScreenProps,
} from './unconfigured_election_screen.tsx';
import { mockUsbDriveStatus } from './test-utils/mock_usb_drive.ts';

const initialProps: UnconfiguredElectionScreenProps = {
  isElectionManagerAuth: true,
  machineName: 'VxScan',
  usbDriveStatus: mockUsbDriveStatus('mounted'),
};

const meta: Meta<typeof UnconfiguredElectionScreen> = {
  title: 'libs-ui/UnconfiguredElectionScreen',
  component: UnconfiguredElectionScreen,
  args: initialProps,
};

export default meta;

export { UnconfiguredElectionScreen };
