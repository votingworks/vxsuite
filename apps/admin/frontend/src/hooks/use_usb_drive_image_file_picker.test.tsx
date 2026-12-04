import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Buffer } from 'node:buffer';
import { assertDefined, err, ok, type Optional } from '@votingworks/basics';
import type { PickImageFile } from '@votingworks/election-definition-ui';
import { mockKiosk } from '@votingworks/test-utils';
import { mockUsbDriveStatus } from '@votingworks/ui';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';
import { useUsbDriveImageFilePicker } from './use_usb_drive_image_file_picker.ts';

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
  window.kiosk = undefined;
});

function renderPicker(
  usbDriveStatus: UsbDriveStatus = mockUsbDriveStatus('mounted')
): Optional<PickImageFile> {
  let pickImageFile: Optional<PickImageFile>;
  function Picker(): JSX.Element {
    pickImageFile = useUsbDriveImageFilePicker();
    return <div />;
  }
  renderInAppContext(<Picker />, { apiMock, usbDriveStatus });
  return pickImageFile;
}

test('offers no picker outside kiosk-browser', () => {
  expect(renderPicker()).toBeUndefined();
});

test('opens the file dialog on the USB drive and reads the picked image', async () => {
  const kiosk = mockKiosk(vi.fn);
  window.kiosk = kiosk;
  const pickImageFile = assertDefined(renderPicker());

  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: ['/test-mount-point/images/seal.PNG'],
  });
  apiMock.electionDefinitionApiClient.readImageFile
    .expectCallWith({ filePath: '/test-mount-point/images/seal.PNG' })
    .resolves(ok(Buffer.from('png contents')));
  const file = assertDefined(await pickImageFile()).unsafeUnwrap();
  expect(kiosk.showOpenDialog).toHaveBeenLastCalledWith({
    properties: ['openFile'],
    defaultPath: '/test-mount-point',
    filters: [{ name: '', extensions: ['svg', 'png', 'jpg', 'jpeg'] }],
  });
  expect(file.name).toEqual('seal.PNG');
  expect(file.type).toEqual('image/png');
  expect(await file.text()).toEqual('png contents');

  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: ['/test-mount-point/seal'],
  });
  apiMock.electionDefinitionApiClient.readImageFile
    .expectCallWith({ filePath: '/test-mount-point/seal' })
    .resolves(ok(Buffer.from('')));
  expect(assertDefined(await pickImageFile()).unsafeUnwrap().type).toEqual('');
});

test('returns nothing when the dialog is canceled and passes read errors through', async () => {
  const kiosk = mockKiosk(vi.fn);
  window.kiosk = kiosk;
  const pickImageFile = assertDefined(renderPicker());

  kiosk.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
  expect(await pickImageFile()).toBeUndefined();

  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: ['/test-mount-point/seal.png'],
  });
  apiMock.electionDefinitionApiClient.readImageFile
    .expectCallWith({ filePath: '/test-mount-point/seal.png' })
    .resolves(err({ type: 'file-too-large' }));
  expect(await pickImageFile()).toEqual(err({ type: 'file-too-large' }));
});
