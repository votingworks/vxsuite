import { expect, test } from 'vitest';
import { FILE_NOT_ON_USB_DRIVE_MESSAGE } from './usb_drive_files.ts';

test('FILE_NOT_ON_USB_DRIVE_MESSAGE', () => {
  expect(FILE_NOT_ON_USB_DRIVE_MESSAGE).toEqual(
    'The file must be on the USB drive.'
  );
});
