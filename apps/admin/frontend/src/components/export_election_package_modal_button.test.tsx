import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useContext, useState } from 'react';
import { userEvent } from '@testing-library/user-event';
import { type Result, deferred, err, ok } from '@votingworks/basics';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import { mockUsbDriveStatus } from '@votingworks/ui';
import {
  mockSessionExpiresAt,
  mockSystemAdministratorUser,
} from '@votingworks/test-utils';
import type { DippedSmartCardAuth } from '@votingworks/types';
import type { ExportDataError } from '@votingworks/admin-backend';
import { act, screen, within } from '../../test/react_testing_library.tsx';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import { ExportElectionPackageModalButton } from './export_election_package_modal_button.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';
import { AppContext } from '../contexts/app_context.ts';

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date(2023, 0, 1),
  });
  apiMock = createApiMock();
});

afterEach(() => {
  vi.useRealTimers();
  apiMock.assertComplete();
});

test('Button renders properly when not clicked', () => {
  renderInAppContext(<ExportElectionPackageModalButton />, {
    apiMock,
  });

  screen.getButton('Save Configuration Package');
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

test.each<{
  usbStatus: UsbDriveStatus['status'];
}>([
  { usbStatus: 'no_drive' },
  { usbStatus: 'ejected' },
  { usbStatus: 'error' },
])(
  'Modal renders insert usb screen appropriately for status $usbStatus',
  async ({ usbStatus }) => {
    renderInAppContext(<ExportElectionPackageModalButton />, {
      usbDriveStatus: mockUsbDriveStatus(usbStatus),
      apiMock,
    });
    await userEvent.click(screen.getButton('Save Configuration Package'));
    await vi.waitFor(() => screen.getByText('No USB Drive Detected'));
    screen.getByText(
      'Insert a USB drive in order to save the configuration package.'
    );

    await userEvent.click(screen.getButton('Cancel'));
    await vi.waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
  }
);

const GIB = 1024 ** 3;
const FAT32_MAX_FILE_SIZE = 2 ** 32 - 1;

const systemAdministratorAuth: DippedSmartCardAuth.SystemAdministratorLoggedIn =
  {
    status: 'logged_in',
    user: mockSystemAdministratorUser(),
    sessionExpiresAt: mockSessionExpiresAt(),
    programmableCard: { status: 'no_card' },
  };

test('Modal renders export confirmation screen when usb detected', async () => {
  apiMock.expectGetElectionPackageSize(1024);
  renderInAppContext(<ExportElectionPackageModalButton />, {
    usbDriveStatus: mockUsbDriveStatus('mounted'),
    apiMock,
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Save Configuration Package' })
  );
  const modal = await screen.findByRole('alertdialog');
  within(modal).getByText('Save Configuration Package');
  within(modal).getByText(
    /A configuration package will be saved to the inserted USB drive./
  );

  const { promise, resolve } = deferred<Result<void, ExportDataError>>();
  apiMock.apiClient.saveElectionPackageToUsb.expectCallWith().returns(promise);
  await userEvent.click(within(modal).getButton('Save'));
  expect(await within(modal).findButton('Saving...')).toBeDisabled();
  // Clicking outside the modal should not close it while the save is in progress.
  await userEvent.click(modal.parentElement!);
  screen.getByRole('alertdialog');
  resolve(ok());
  await within(modal).findByText('Configuration Package Saved');

  screen.getByText(
    'You may now eject the USB drive. Use the saved configuration package on the USB drive to configure your other VxSuite machines.'
  );

  apiMock.expectEjectUsbDrive();
  await userEvent.click(screen.getButton('Eject USB'));

  await userEvent.click(screen.getButton('Close'));
  await vi.waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  );
});

test('Modal keeps showing the save in progress as the USB drive fills up', async () => {
  let setUsbDriveStatus!: (usbDriveStatus: UsbDriveStatus) => void;
  function WithUsbDriveStatus(): JSX.Element {
    const appContext = useContext(AppContext);
    const [usbDriveStatus, setState] = useState<UsbDriveStatus>(
      mockUsbDriveStatus('mounted', { availableBytes: 2 * GIB })
    );
    setUsbDriveStatus = setState;
    return (
      <AppContext.Provider value={{ ...appContext, usbDriveStatus }}>
        <ExportElectionPackageModalButton />
      </AppContext.Provider>
    );
  }

  apiMock.expectGetElectionPackageSize(GIB);
  renderInAppContext(<WithUsbDriveStatus />, { apiMock });
  await userEvent.click(screen.getButton('Save Configuration Package'));
  const modal = await screen.findByRole('alertdialog');

  const { promise, resolve } = deferred<Result<void, ExportDataError>>();
  apiMock.apiClient.saveElectionPackageToUsb.expectCallWith().returns(promise);
  await userEvent.click(await within(modal).findButton('Save'));
  await within(modal).findButton('Saving...');

  act(() =>
    setUsbDriveStatus(
      mockUsbDriveStatus('mounted', { availableBytes: GIB / 2 })
    )
  );
  within(modal).getButton('Saving...');
  expect(
    within(modal).queryByText('Not Enough Space on USB Drive')
  ).not.toBeInTheDocument();

  resolve(ok());
  await within(modal).findByText('Configuration Package Saved');
});

test('Modal renders error message appropriately', async () => {
  apiMock.expectGetElectionPackageSize(1024);
  renderInAppContext(<ExportElectionPackageModalButton />, {
    apiMock,
    usbDriveStatus: mockUsbDriveStatus('mounted'),
  });
  await userEvent.click(screen.getButton('Save Configuration Package'));
  await screen.findByRole('heading', { name: 'Save Configuration Package' });

  apiMock.expectSaveElectionPackageToUsb(
    err({ type: 'missing-usb-drive', message: '' })
  );
  await userEvent.click(await screen.findButton('Save'));

  await screen.findByRole('heading', {
    name: 'Failed to Save Configuration Package',
  });
  screen.getByText(/An error occurred: No USB drive detected/);

  await userEvent.click(screen.getButton('Close'));
  await vi.waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  );
});

test('Modal waits for the election package size before offering to save', async () => {
  const { promise, resolve } = deferred<number>();
  apiMock.apiClient.getElectionPackageSize.expectCallWith().returns(promise);
  renderInAppContext(<ExportElectionPackageModalButton />, {
    apiMock,
    usbDriveStatus: mockUsbDriveStatus('mounted'),
  });
  await userEvent.click(screen.getButton('Save Configuration Package'));
  await screen.findByRole('heading', { name: 'Save Configuration Package' });
  expect(
    screen.queryByRole('button', { name: 'Save' })
  ).not.toBeInTheDocument();
  screen.getButton('Cancel');

  resolve(1024);
  await screen.findButton('Save');
});

test('Modal tells a system administrator to format the USB drive from Settings when the package exceeds the FAT32 limit', async () => {
  apiMock.expectGetElectionPackageSize(5 * GIB);
  renderInAppContext(<ExportElectionPackageModalButton />, {
    apiMock,
    auth: systemAdministratorAuth,
    usbDriveStatus: mockUsbDriveStatus('mounted', {
      fstype: 'fat32',
      maxFileSize: FAT32_MAX_FILE_SIZE,
      totalBytes: 32 * GIB,
      availableBytes: 32 * GIB,
    }),
  });
  await userEvent.click(screen.getButton('Save Configuration Package'));
  const modal = await screen.findByRole('alertdialog');
  await within(modal).findByRole('heading', {
    name: 'Configuration Package Too Large for USB Drive',
  });
  within(modal).getByText(/The configuration package is/);
  within(modal).getByText('5.0 GB');
  within(modal).getByText(/current format can't hold files larger than/);
  within(modal).getByText('4.0 GB');
  expect(within(modal).queryByText(/FAT32/)).not.toBeInTheDocument();
  within(modal).getByText(
    /Reformat the USB drive from the Settings screen to continue\./
  );
  expect(
    within(modal)
      .getAllByRole('button')
      .map((button) => button.textContent)
  ).toEqual(['Close']);

  await userEvent.click(within(modal).getButton('Close'));
  await vi.waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  );
});

test('Modal tells an election manager to ask for formatting when the package exceeds the FAT32 limit', async () => {
  apiMock.expectGetElectionPackageSize(5 * GIB);
  renderInAppContext(<ExportElectionPackageModalButton />, {
    apiMock,
    usbDriveStatus: mockUsbDriveStatus('mounted', {
      fstype: 'fat32',
      maxFileSize: FAT32_MAX_FILE_SIZE,
      totalBytes: 32 * GIB,
      availableBytes: 32 * GIB,
    }),
  });
  await userEvent.click(screen.getButton('Save Configuration Package'));
  await screen.findByRole('heading', {
    name: 'Configuration Package Too Large for USB Drive',
  });
  screen.getByText(/Ask a system administrator to reformat the USB drive/);
  await userEvent.click(screen.getButton('Close'));
});

test('Modal explains when the USB drive is too full', async () => {
  apiMock.expectGetElectionPackageSize(5 * GIB);
  renderInAppContext(<ExportElectionPackageModalButton />, {
    apiMock,
    auth: systemAdministratorAuth,
    usbDriveStatus: mockUsbDriveStatus('mounted', {
      totalBytes: 32 * GIB,
      availableBytes: 2 * GIB,
    }),
  });
  await userEvent.click(screen.getButton('Save Configuration Package'));
  await screen.findByRole('heading', {
    name: 'Not Enough Space on USB Drive',
  });
  screen.getByText(/the USB drive only has/);
  screen.getByText('2.0 GB');
  screen.getByText(
    /Remove files from the USB drive or reformat it from the Settings screen to continue\./
  );
  await userEvent.click(screen.getButton('Close'));
});

test('Modal tells an election manager to remove files when the USB drive is too full', async () => {
  apiMock.expectGetElectionPackageSize(5 * GIB);
  renderInAppContext(<ExportElectionPackageModalButton />, {
    apiMock,
    usbDriveStatus: mockUsbDriveStatus('mounted', {
      totalBytes: 32 * GIB,
      availableBytes: 2 * GIB,
    }),
  });
  await userEvent.click(screen.getButton('Save Configuration Package'));
  await screen.findByRole('heading', {
    name: 'Not Enough Space on USB Drive',
  });
  screen.getByText(/Remove files from the USB drive to continue\./);
  await userEvent.click(screen.getButton('Close'));
});

test('Modal explains when the USB drive is too small to ever fit the package, even if reformatted', async () => {
  apiMock.expectGetElectionPackageSize(5 * GIB);
  renderInAppContext(<ExportElectionPackageModalButton />, {
    apiMock,
    auth: systemAdministratorAuth,
    usbDriveStatus: mockUsbDriveStatus('mounted', {
      fstype: 'fat32',
      maxFileSize: FAT32_MAX_FILE_SIZE,
      totalBytes: 4 * GIB,
      availableBytes: 4 * GIB,
    }),
  });
  await userEvent.click(screen.getButton('Save Configuration Package'));
  await screen.findByRole('heading', {
    name: 'USB Drive Too Small',
  });
  screen.getByText(/the USB drive can only hold/);
  screen.getByText('4.0 GB');
  screen.getByText(/Use a larger USB drive\./);
  await userEvent.click(screen.getButton('Close'));
});

test.each<{ error: ExportDataError; message: string }>([
  {
    error: { type: 'file-too-large', message: '' },
    message: 'File is too large for the USB drive format',
  },
  {
    error: { type: 'insufficient-space', message: '' },
    message: 'Not enough space on the USB drive',
  },
])('Modal renders the $error.type error', async ({ error, message }) => {
  apiMock.expectGetElectionPackageSize(1024);
  renderInAppContext(<ExportElectionPackageModalButton />, {
    apiMock,
    usbDriveStatus: mockUsbDriveStatus('mounted'),
  });
  await userEvent.click(screen.getButton('Save Configuration Package'));
  apiMock.expectSaveElectionPackageToUsb(err(error));
  await userEvent.click(await screen.findButton('Save'));
  await screen.findByRole('heading', {
    name: 'Failed to Save Configuration Package',
  });
  screen.getByText(`An error occurred: ${message}.`);
});
