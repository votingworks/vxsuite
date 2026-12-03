/// <reference types="kiosk-browser" />
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { advancePromises, mockKiosk } from '@votingworks/test-utils';
import { userEvent } from '@testing-library/user-event';
import { err, ok } from '@votingworks/basics';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import { mockUsbDriveStatus } from '@votingworks/ui';
import { screen } from '../../test/react_testing_library.tsx';
import { SaveBackendFileModal } from './save_backend_file_modal.tsx';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';

let apiMock: ApiMock;

beforeEach(() => {
  const kiosk = mockKiosk(vi.fn);
  window.kiosk = kiosk;
  apiMock = createApiMock();
});

afterEach(() => {
  window.kiosk = undefined;
  apiMock.assertComplete();
});

test('render no usb found screen when there is not a valid mounted usb drive', async () => {
  const usbStatuses: Array<UsbDriveStatus['status']> = [
    'no_drive',
    'ejected',
    'error',
  ];

  for (const status of usbStatuses) {
    const closeFn = vi.fn();
    const { unmount } = renderInAppContext(
      <SaveBackendFileModal
        saveFileStatus="idle"
        saveFile={vi.fn()}
        saveFileResult={undefined}
        resetSaveFileResult={vi.fn()}
        onClose={closeFn}
        filename="export.csv"
        fileTypeTitle="Batch Export"
        fileType="batch export"
      />,
      {
        usbDriveStatus: mockUsbDriveStatus(status),
        apiMock,
      }
    );
    screen.getByText('No USB Drive Detected');

    await userEvent.click(screen.getButton('Cancel'));
    expect(closeFn).toHaveBeenCalled();

    unmount();
  }
});

test('happy usb path - save to default location', async () => {
  const saveFile = vi.fn().mockResolvedValue(ok());

  renderInAppContext(
    <SaveBackendFileModal
      saveFileStatus="idle"
      saveFile={saveFile}
      saveFileResult={undefined}
      resetSaveFileResult={vi.fn()}
      onClose={vi.fn()}
      filename="export.csv"
      fileTypeTitle="Batch Export"
      fileType="batch export"
    />,
    {
      usbDriveStatus: mockUsbDriveStatus('mounted'),
    }
  );
  await screen.findByText('Save Batch Export');

  // TODO: remove when USB status comes from backend. currently, allows
  // component to set the usb drive path in useEffect
  await advancePromises();

  await userEvent.click(screen.getButton('Save'));
  await vi.waitFor(() => {
    expect(saveFile).toHaveBeenCalledWith({
      filename: 'export.csv',
    });
  });
});

test('shows loading button when mutation is loading, even if usb drive is removed', async () => {
  const closeFn = vi.fn();
  renderInAppContext(
    <SaveBackendFileModal
      saveFileStatus="loading"
      saveFile={vi.fn()}
      saveFileResult={undefined}
      resetSaveFileResult={vi.fn()}
      onClose={closeFn}
      filename="export.csv"
      fileTypeTitle="Batch Export"
      fileType="batch export"
    />,
    {
      usbDriveStatus: mockUsbDriveStatus('no_drive'),
      apiMock,
    }
  );
  screen.getByRole('heading', { name: 'Save Batch Export' });
  screen.getByText('export.csv');
  expect(screen.getButton('Saving...')).toBeDisabled();
  expect(screen.getButton('Cancel')).toBeDisabled();
  await userEvent.click(screen.getButton('Cancel'));
  await userEvent.keyboard('{Escape}');
  expect(closeFn).not.toHaveBeenCalled();
});

test('shows success screen if success and resets mutation on close', async () => {
  const resetSaveFileResult = vi.fn();
  renderInAppContext(
    <SaveBackendFileModal
      saveFileStatus="success"
      saveFile={vi.fn()}
      saveFileResult={ok([])}
      resetSaveFileResult={resetSaveFileResult}
      onClose={vi.fn()}
      filename="export.csv"
      fileTypeTitle="Batch Export"
      fileType="batch export"
    />,
    {
      apiMock,
    }
  );
  screen.getByText('Batch Export Saved');
  await userEvent.click(screen.getButton('Close'));
  await vi.waitFor(() => {
    expect(resetSaveFileResult).toBeCalled();
  });
});

test('shows error screen if mutation has error status', () => {
  renderInAppContext(
    <SaveBackendFileModal
      saveFileStatus="error"
      saveFile={vi.fn()}
      saveFileResult={undefined}
      resetSaveFileResult={vi.fn()}
      onClose={vi.fn()}
      filename="export.csv"
      fileTypeTitle="Batch Export"
      fileType="batch export"
    />,
    {
      apiMock,
    }
  );
  screen.getByText('Batch Export Not Saved');
});

test('shows error screen if saving file failed on backend', () => {
  renderInAppContext(
    <SaveBackendFileModal
      saveFileStatus="success"
      saveFile={vi.fn()}
      saveFileResult={err({ type: 'permission-denied', message: 'any' })}
      resetSaveFileResult={vi.fn()}
      onClose={vi.fn()}
      filename="export.csv"
      fileTypeTitle="Batch Export"
      fileType="batch export"
    />,
    {
      apiMock,
    }
  );
  screen.getByText('Batch Export Not Saved');
  screen.getByText(
    'Failed to save batch export. Unable to write to USB drive.'
  );
});
