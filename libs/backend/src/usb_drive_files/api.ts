import type { UsbDrive } from '@votingworks/usb-drive';
import {
  type UsbDriveFileSelector,
  listUsbDriveDirectory,
  searchUsbDrive,
} from './usb_drive_files.js';

function buildApi({ usbDrive }: { usbDrive: UsbDrive }) {
  return {
    listUsbDriveDirectory: async (input: {
      relativePath: string;
      selector: UsbDriveFileSelector;
    }) => listUsbDriveDirectory(usbDrive, input.relativePath, input.selector),

    searchUsbDrive: async (input: { selector: UsbDriveFileSelector }) =>
      searchUsbDrive(usbDrive, input.selector),
  };
}

/** Grout API methods for browsing files on the USB drive. */
export type UsbDriveFilesApiMethods = ReturnType<typeof buildApi>;

/** Creates a shareable implementation of {@link UsbDriveFilesApiMethods}. */
export function createUsbDriveFilesApi({
  usbDrive,
}: {
  usbDrive: UsbDrive;
}): UsbDriveFilesApiMethods {
  return buildApi({ usbDrive });
}
