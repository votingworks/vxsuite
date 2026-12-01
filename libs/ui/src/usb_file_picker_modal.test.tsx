import { beforeEach, expect, type Mock, type Mocked, test, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { userEvent } from '@testing-library/user-event';
import type {
  UsbDriveEntry,
  UsbDriveFileSelector,
  UsbDriveFilesApiMethods,
} from '@votingworks/backend';
import { err, ok } from '@votingworks/basics';
import { render, screen } from '../test/react_testing_library.js';
import { QUERY_CLIENT_DEFAULT_OPTIONS } from './react_query.js';
import { createUsbDriveFilesApi } from './usb_drive_files_api.js';
import { UsbFilePickerModal } from './usb_file_picker_modal.js';

const CVR_SELECTOR: UsbDriveFileSelector = { type: 'cast-vote-record-export' };

const nestedExport: UsbDriveEntry = {
  type: 'cast-vote-record-export',
  name: 'machine_0000__2024-11-05_20-00-00',
  relativePath: 'election/cast-vote-records/machine_0000__2024-11-05_20-00-00',
  cvrCount: 1234,
  exportTimestamp: new Date('2024-11-05T20:00:00Z'),
  isTestMode: false,
  scannerIds: ['0000'],
};

const renamedExport: UsbDriveEntry = {
  type: 'cast-vote-record-export',
  name: 'renamed',
  relativePath: 'backup/renamed',
  cvrCount: 1,
  exportTimestamp: new Date('2024-11-05T20:00:00Z'),
  isTestMode: true,
  scannerIds: ['0000'],
};

let mockApiClient: Mocked<UsbDriveFilesApiMethods>;
let onSelect: Mock<(entry: UsbDriveEntry) => void>;
let onCancel: Mock<() => void>;

beforeEach(() => {
  mockApiClient = {
    listUsbDriveDirectory: vi.fn(),
    searchUsbDrive: vi.fn(),
  };
  onSelect = vi.fn();
  onCancel = vi.fn();
});

function renderModal(selector: UsbDriveFileSelector = CVR_SELECTOR) {
  const queryClient = new QueryClient({
    defaultOptions: QUERY_CLIENT_DEFAULT_OPTIONS,
  });
  render(
    <QueryClientProvider client={queryClient}>
      <UsbFilePickerModal
        api={createUsbDriveFilesApi(() => mockApiClient)}
        title="Select CVR Export"
        selector={selector}
        onSelect={onSelect}
        onCancel={onCancel}
      />
    </QueryClientProvider>
  );
}

test('selects an export found by searching the drive', async () => {
  mockApiClient.searchUsbDrive.mockResolvedValue(
    ok({ entries: [nestedExport, renamedExport], truncated: false })
  );
  renderModal();

  await screen.findByText(nestedExport.name);
  screen.getByText(/Official, 1,234 CVRs/);
  screen.getByText(/backup\/renamed · Test, 1 CVRs/);
  expect(mockApiClient.searchUsbDrive).toHaveBeenCalledWith({
    selector: CVR_SELECTOR,
  });

  const selectButton = screen.getButton('Select');
  expect(selectButton).toBeDisabled();
  await userEvent.click(screen.getByText('renamed'));
  await vi.waitFor(() => expect(selectButton).toBeEnabled());
  await userEvent.click(selectButton);
  await vi.waitFor(() => expect(onSelect).toHaveBeenCalledWith(renamedExport));
});

test('search states', async () => {
  mockApiClient.searchUsbDrive.mockResolvedValueOnce(
    ok({ entries: [], truncated: false })
  );
  renderModal();
  await screen.findByText(/No matches found/);
  await userEvent.click(screen.getButton('Cancel'));
  await vi.waitFor(() => expect(onCancel).toHaveBeenCalled());
});

test('search error and truncation', async () => {
  mockApiClient.searchUsbDrive.mockResolvedValueOnce(err('no-usb-drive'));
  renderModal();
  await screen.findByText('No USB drive detected.');

  mockApiClient.searchUsbDrive.mockResolvedValueOnce(
    ok({ entries: [nestedExport], truncated: true })
  );
  renderModal({ type: 'file', extensions: ['json'] });
  await screen.findByText('Showing the first 1 matches.');

  mockApiClient.searchUsbDrive.mockResolvedValueOnce(err('invalid-path'));
  renderModal();
  await screen.findByText(
    'This folder is no longer available on the USB drive.'
  );
});

test('browses folders and selects a file', async () => {
  mockApiClient.searchUsbDrive.mockResolvedValue(
    ok({ entries: [], truncated: false })
  );
  const file: UsbDriveEntry = {
    type: 'file',
    name: 'results.json',
    relativePath: 'exports/results.json',
    size: 2048,
    mtime: new Date('2024-11-05T20:00:00Z'),
  };
  mockApiClient.listUsbDriveDirectory.mockImplementation(({ relativePath }) =>
    Promise.resolve(
      relativePath === ''
        ? ok([{ type: 'directory', name: 'exports', relativePath: 'exports' }])
        : relativePath === 'exports'
          ? ok([file])
          : err('permission-denied')
    )
  );
  renderModal({ type: 'file', extensions: ['json'] });

  await userEvent.click(await screen.findByText('Browse'));
  await userEvent.click(await screen.findByText('exports'));
  await userEvent.click(await screen.findByText('results.json'));
  screen.getByText(/2.0 KB/);
  await userEvent.click(screen.getButton('Select'));
  await vi.waitFor(() => expect(onSelect).toHaveBeenCalledWith(file));

  await userEvent.click(screen.getButton('USB Drive'));
  await screen.findByText('exports');
  expect(mockApiClient.listUsbDriveDirectory).toHaveBeenCalledWith({
    relativePath: 'exports',
    selector: { type: 'file', extensions: ['json'] },
  });
});

test('browse breadcrumbs, empty folders, and errors', async () => {
  mockApiClient.searchUsbDrive.mockResolvedValue(
    ok({ entries: [], truncated: false })
  );
  mockApiClient.listUsbDriveDirectory.mockImplementation(({ relativePath }) =>
    Promise.resolve(
      relativePath === ''
        ? ok([{ type: 'directory', name: 'a', relativePath: 'a' }])
        : relativePath === 'a'
          ? ok([{ type: 'directory', name: 'b', relativePath: 'a/b' }])
          : relativePath === 'a/b'
            ? ok([])
            : err('not-found')
    )
  );
  renderModal();

  await userEvent.click(await screen.findByText('Browse'));
  await userEvent.click(await screen.findByText('a'));
  await userEvent.click(await screen.findByText('b'));
  await screen.findByText('This folder has no matching items.');

  await userEvent.click(screen.getButton('a'));
  await screen.findByText('b');

  mockApiClient.listUsbDriveDirectory.mockResolvedValue(err('not-found'));
  await userEvent.click(screen.getButton('b'));
  await screen.findByText(
    'This folder is no longer available on the USB drive.'
  );
});

test('browse permission error', async () => {
  mockApiClient.searchUsbDrive.mockResolvedValue(
    ok({ entries: [], truncated: false })
  );
  mockApiClient.listUsbDriveDirectory.mockResolvedValue(
    err('permission-denied')
  );
  renderModal();
  await userEvent.click(await screen.findByText('Browse'));
  await screen.findByText('Unable to read this folder on the USB drive.');
});
