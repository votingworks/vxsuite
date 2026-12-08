import { afterEach, beforeEach, expect, type Mock, test, vi } from 'vitest';
import { Buffer } from 'node:buffer';
import { useContext, useState } from 'react';
import { userEvent } from '@testing-library/user-event';
import { assertDefined, err, ok } from '@votingworks/basics';
import type { ImageFileButtonProps } from '@votingworks/election-definition-ui';
import { mockKiosk } from '@votingworks/test-utils';
import { mockUsbDriveStatus } from '@votingworks/ui';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '../../test/react_testing_library.tsx';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';
import { AppContext } from '../contexts/app_context.ts';
import { UsbDriveImageFileButton } from './usb_drive_image_file_button.tsx';

let apiMock: ApiMock;
let kiosk: ReturnType<typeof mockKiosk>;

beforeEach(() => {
  apiMock = createApiMock();
  kiosk = mockKiosk(vi.fn);
  window.kiosk = kiosk;
});

afterEach(() => {
  apiMock.assertComplete();
  window.kiosk = undefined;
});

function renderButton(
  initialUsbDriveStatus: UsbDriveStatus
): Mock<ImageFileButtonProps['onPick']> {
  const onPick = vi
    .fn<ImageFileButtonProps['onPick']>()
    .mockResolvedValue(undefined);
  function Harness(): JSX.Element {
    const appContext = useContext(AppContext);
    const [usbDriveStatus, setUsbDriveStatus] = useState(initialUsbDriveStatus);
    return (
      <AppContext.Provider value={{ ...appContext, usbDriveStatus }}>
        <button
          type="button"
          onClick={() => setUsbDriveStatus(mockUsbDriveStatus('mounted'))}
        >
          Insert USB Drive
        </button>
        <UsbDriveImageFileButton onPick={onPick}>
          Upload
        </UsbDriveImageFileButton>
      </AppContext.Provider>
    );
  }
  renderInAppContext(<Harness />, { apiMock });
  return onPick;
}

test('opens the file dialog on the USB drive and reads the picked image', async () => {
  const onPick = renderButton(mockUsbDriveStatus('mounted'));

  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: ['/test-mount-point/images/seal.PNG'],
  });
  apiMock.electionDefinitionApiClient.readImageFile
    .expectCallWith({ filePath: '/test-mount-point/images/seal.PNG' })
    .resolves(ok(Buffer.from('png contents')));
  await userEvent.click(screen.getButton('Upload'));
  await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
  expect(kiosk.showOpenDialog).toHaveBeenLastCalledWith({
    properties: ['openFile'],
    defaultPath: '/test-mount-point',
    filters: [{ name: '', extensions: ['svg', 'png', 'jpg', 'jpeg'] }],
  });
  const file = assertDefined(onPick.mock.calls[0])[0].unsafeUnwrap();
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
  await userEvent.click(screen.getButton('Upload'));
  await waitFor(() => expect(onPick).toHaveBeenCalledTimes(2));
  expect(assertDefined(onPick.mock.calls[1])[0].unsafeUnwrap().type).toEqual(
    ''
  );
});

test('does nothing when the dialog is canceled and passes read errors through', async () => {
  const onPick = renderButton(mockUsbDriveStatus('mounted'));

  kiosk.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
  await userEvent.click(screen.getButton('Upload'));
  await waitFor(() => expect(kiosk.showOpenDialog).toHaveBeenCalledTimes(1));
  expect(onPick).not.toHaveBeenCalled();

  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: ['/test-mount-point/seal.png'],
  });
  apiMock.electionDefinitionApiClient.readImageFile
    .expectCallWith({ filePath: '/test-mount-point/seal.png' })
    .resolves(err({ type: 'file-too-large' }));
  await userEvent.click(screen.getButton('Upload'));
  await waitFor(() =>
    expect(onPick).toHaveBeenCalledWith(err({ type: 'file-too-large' }))
  );
});

test('asks for a USB drive and opens the file dialog once one is inserted', async () => {
  renderButton(mockUsbDriveStatus('no_drive'));

  await userEvent.click(screen.getButton('Upload'));
  const modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', { name: 'No USB Drive Detected' });
  within(modal).getByText('Insert a USB drive to upload an image.');
  expect(kiosk.showOpenDialog).not.toHaveBeenCalled();

  kiosk.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
  fireEvent.click(
    screen.getButton('Insert USB Drive', { useSparinglyIncludeHidden: true })
  );
  await waitFor(() => expect(kiosk.showOpenDialog).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

test('stops waiting for a USB drive when canceled', async () => {
  renderButton(mockUsbDriveStatus('no_drive'));

  await userEvent.click(screen.getButton('Upload'));
  const modal = await screen.findByRole('alertdialog');
  await userEvent.click(within(modal).getButton('Cancel'));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

  fireEvent.click(
    screen.getButton('Insert USB Drive', { useSparinglyIncludeHidden: true })
  );
  expect(kiosk.showOpenDialog).not.toHaveBeenCalled();
});
