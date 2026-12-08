/** Why VxAdmin refused a file picked from somewhere other than the USB drive. */
export interface FileNotOnUsbDriveError {
  readonly type: 'file-not-on-usb-drive';
}

export const FILE_NOT_ON_USB_DRIVE_MESSAGE =
  'The file must be on the USB drive.';
