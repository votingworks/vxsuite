import React from 'react';
import { expect, test, vi } from 'vitest';
import { err, ok, type Result } from '@votingworks/basics';
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
} from '@tanstack/react-query';
import { act } from '@testing-library/react';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import { userEvent } from '@testing-library/user-event';
import { render, screen } from '../test/react_testing_library.tsx';
import {
  FormatUsbButton,
  type FormatUsbButtonProps,
} from './format_usb_modal.tsx';
import { mockUsbDriveStatus } from './test-utils/mock_usb_drive.ts';
import { QUERY_CLIENT_DEFAULT_OPTIONS } from './react_query.ts';

const mockMutate = vi
  .fn<() => Promise<Result<void, Error>>>()
  .mockResolvedValue(ok());

const mockEject = vi.fn<() => Promise<void>>().mockResolvedValue();

const queryClient = new QueryClient({
  defaultOptions: QUERY_CLIENT_DEFAULT_OPTIONS,
});

function MockComponent({
  usbDriveStatus,
}: Pick<FormatUsbButtonProps, 'usbDriveStatus'>): JSX.Element {
  const mutation = useMutation(mockMutate);
  const ejectMutation = useMutation(mockEject);

  return (
    <FormatUsbButton
      usbDriveStatus={usbDriveStatus}
      formatUsbDriveMutation={mutation}
      ejectUsbDriveMutation={ejectMutation}
    />
  );
}

interface ControlledMockProps {
  initialUsbDriveStatus: UsbDriveStatus;
}

function ControlledMockComponent({
  initialUsbDriveStatus,
}: ControlledMockProps): JSX.Element {
  const [usbDriveStatus, setUsbDriveStatus] = React.useState<UsbDriveStatus>(
    initialUsbDriveStatus
  );
  const mutation = useMutation(
    vi.fn<() => Promise<Result<void, Error>>>().mockImplementation(() => {
      // Simulate drive status going to no_drive mid-format (the flicker bug)
      act(() => setUsbDriveStatus(mockUsbDriveStatus('no_drive')));
      return Promise.resolve(ok());
    })
  );
  const ejectMutation = useMutation(mockEject);

  return (
    <FormatUsbButton
      usbDriveStatus={usbDriveStatus}
      formatUsbDriveMutation={mutation}
      ejectUsbDriveMutation={ejectMutation}
    />
  );
}

test('formatting', async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <MockComponent usbDriveStatus={mockUsbDriveStatus('error')} />
    </QueryClientProvider>
  );

  await userEvent.click(screen.getButton('Format USB Drive'));
  await screen.findByRole('heading', { name: 'Format USB Drive' });
  screen.getByText(
    'Formatting will delete all files on the USB drive. Back up USB drive files before formatting.'
  );
  await userEvent.click(screen.getButton('Format USB Drive'));
  await screen.findByText(
    'USB drive successfully formatted. It can now be used with VotingWorks components.'
  );
  expect(mockMutate).toHaveBeenCalledOnce();
});

test('ejecting after formatting', async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <MockComponent usbDriveStatus={mockUsbDriveStatus('mounted')} />
    </QueryClientProvider>
  );

  await userEvent.click(screen.getButton('Format USB Drive'));
  await screen.findByRole('heading', { name: 'Format USB Drive' });
  await userEvent.click(screen.getButton('Format USB Drive'));
  await screen.findByRole('heading', { name: 'USB Drive Formatted' });
  await userEvent.click(screen.getButton('Eject USB'));
  await vi.waitFor(() => expect(mockEject).toHaveBeenCalledOnce());
});

test('modal open and close', async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <MockComponent usbDriveStatus={mockUsbDriveStatus('error')} />
    </QueryClientProvider>
  );

  await userEvent.click(screen.getButton('Format USB Drive'));
  await screen.findByRole('heading', { name: 'Format USB Drive' });
  await userEvent.click(screen.getButton('Close'));
  expect(
    screen.queryByRole('heading', { name: 'Format USB Drive' })
  ).toBeNull();
});

test('already-formatted usb drives', async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <MockComponent usbDriveStatus={mockUsbDriveStatus('mounted')} />
    </QueryClientProvider>
  );

  await userEvent.click(screen.getButton('Format USB Drive'));
  await screen.findByRole('heading', { name: 'Format USB Drive' });
  screen.getByText('fully compatible');
});

test('FAT32 usb drives are partially compatible', async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <MockComponent
        usbDriveStatus={mockUsbDriveStatus('mounted', {
          fstype: 'fat32',
          maxFileSize: 2 ** 32 - 1,
        })}
      />
    </QueryClientProvider>
  );

  await userEvent.click(screen.getButton('Format USB Drive'));
  await screen.findByRole('heading', { name: 'Format USB Drive' });
  screen.getByText(/already compatible with VotingWorks components/);
  screen.getByText(/can't store individual files larger than/);
  screen.getByText('4 GB');
  expect(screen.queryByText(/FAT32/)).not.toBeInTheDocument();
  screen.getByText(/reformat the drive to remove the limit/);
});

test('no usb drive inserted shows prompt', async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <MockComponent usbDriveStatus={mockUsbDriveStatus('no_drive')} />
    </QueryClientProvider>
  );

  await userEvent.click(screen.getButton('Format USB Drive'));
  await screen.findByRole('heading', { name: 'No USB Drive Detected' });
  screen.getByText('Insert a USB drive you would like to format.');
  await userEvent.click(screen.getButton('Cancel'));
  expect(
    screen.queryByRole('heading', { name: 'No USB Drive Detected' })
  ).toBeNull();
});

test('done screen shown even when status becomes no_drive during formatting', async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <ControlledMockComponent
        initialUsbDriveStatus={mockUsbDriveStatus('error')}
      />
    </QueryClientProvider>
  );

  await userEvent.click(screen.getButton('Format USB Drive'));
  await screen.findByRole('heading', { name: 'Format USB Drive' });
  await userEvent.click(screen.getButton('Format USB Drive'));

  // Despite status becoming no_drive during formatting, done screen must appear
  await screen.findByText(
    'USB drive successfully formatted. It can now be used with VotingWorks components.'
  );
});

test('error during formatting', async () => {
  const failMutate = vi
    .fn<() => Promise<Result<void, Error>>>()
    .mockResolvedValue(err(new Error('disk write failed')));

  function ErrorMockComponent(): JSX.Element {
    const mutation = useMutation(failMutate);
    const ejectMutation = useMutation(mockEject);
    return (
      <FormatUsbButton
        usbDriveStatus={mockUsbDriveStatus('error')}
        formatUsbDriveMutation={mutation}
        ejectUsbDriveMutation={ejectMutation}
      />
    );
  }

  render(
    <QueryClientProvider client={queryClient}>
      <ErrorMockComponent />
    </QueryClientProvider>
  );

  await userEvent.click(screen.getButton('Format USB Drive'));
  await screen.findByRole('heading', { name: 'Format USB Drive' });
  await userEvent.click(screen.getButton('Format USB Drive'));
  await screen.findByRole('heading', { name: 'Failed to Format USB Drive' });
  screen.getByText('Failed to format USB drive: disk write failed');
});
