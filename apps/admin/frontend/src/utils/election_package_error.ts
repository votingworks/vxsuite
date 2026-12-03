import type { ElectionPackageError } from '@votingworks/backend';
import { throwIllegalValue } from '@votingworks/basics';
import {
  FILE_NOT_ON_USB_DRIVE_MESSAGE,
  type FileNotOnUsbDriveError,
  systemLimitViolationToString,
} from '@votingworks/utils';

/** Describes why an election package couldn't be read, for the user. */
export function electionPackageErrorMessage(
  error: ElectionPackageError | FileNotOnUsbDriveError
): string {
  switch (error.type) {
    case 'file-not-on-usb-drive':
      return FILE_NOT_ON_USB_DRIVE_MESSAGE;
    case 'invalid-zip':
      return 'Invalid election package zip file.';
    case 'invalid-election':
      return 'Invalid election definition file.';
    case 'invalid-system-settings':
      return 'Invalid system settings file.';
    case 'invalid-metadata':
      return 'Invalid metadata file.';
    case 'system-limit-violation':
      return systemLimitViolationToString(error.violation);
    default: {
      throwIllegalValue(error, 'type');
    }
  }
}
