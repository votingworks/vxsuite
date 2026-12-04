import type { FileNotOnUsbDriveError } from './usb_drive_files.ts';

export const MAX_IMAGE_FILE_BYTES = 5 * 1_000 * 1_000;

/**
 * Why an image file picked from the filesystem could not be read.
 */
export type ImageFileReadError =
  | FileNotOnUsbDriveError
  | { readonly type: 'file-too-large' }
  | { readonly type: 'file-unreadable' };
