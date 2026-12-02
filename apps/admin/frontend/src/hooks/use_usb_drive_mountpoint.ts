import { useContext } from 'react';
import type { Optional } from '@votingworks/basics';
import { AppContext } from '../contexts/app_context.js';

export function useUsbDriveMountpoint(): Optional<string> {
  const { usbDriveStatus } = useContext(AppContext);
  return usbDriveStatus.status === 'mounted'
    ? usbDriveStatus.mountpoint
    : undefined;
}
