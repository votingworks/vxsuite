import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import React from 'react';
import { err } from '@votingworks/basics';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import {
  mockElectionManagerUser,
  mockSessionExpiresAt,
  mockSystemAdministratorUser,
  hasTextAcrossElements,
  suppressingConsoleOutput,
  mockVendorUser,
} from '@votingworks/test-utils';
import {
  AdjudicationReason,
  DEFAULT_SYSTEM_SETTINGS,
  constructElectionKey,
  type ElectionDefinition,
  formatElectionHashes,
} from '@votingworks/types';
import { userEvent } from '@testing-library/user-event';
import { mockUsbDriveStatus } from '@votingworks/ui';
import { render, within, screen } from '../test/react_testing_library.tsx';
import { App } from './app.tsx';
import { type ApiMock, createApiMock } from '../test/api.tsx';
import { mockBatch, mockStatus } from '../test/fixtures.ts';

const electionDefinition = readElectionGeneralDefinition();
const electionKey = constructElectionKey(electionDefinition.election);

let apiMock: ApiMock;

beforeEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');

  apiMock = createApiMock();
  apiMock.setAuthStatus({
    status: 'logged_out',
    reason: 'machine_locked',
  });
  apiMock.setUsbDriveStatus({
    status: 'no_drive',
  });
  apiMock.expectGetSystemSettings();
  apiMock.expectGetMachineConfig();
  apiMock.setStatus();
  apiMock.expectGetPollingPlaceId('23-polling-place');
});

afterEach(() => {
  apiMock.assertComplete();
});

function expectConfigureFromElectionPackageOnUsbDrive() {
  apiMock.expectConfigure(electionDefinition);
  apiMock.expectGetSystemSettings(DEFAULT_SYSTEM_SETTINGS);
  apiMock.expectGetElectionRecord(electionDefinition);
}

export async function authenticateAsVendor(
  lockScreenText = 'VxCentralScan Locked'
): Promise<void> {
  // First verify that we're logged out
  await screen.findByText(lockScreenText);

  apiMock.setAuthStatus({
    status: 'logged_in',
    user: mockVendorUser(),
    sessionExpiresAt: mockSessionExpiresAt(),
  });
  await screen.findByText('Lock Machine');
}

export async function authenticateAsSystemAdministrator(
  lockScreenText = 'VxCentralScan Locked'
): Promise<void> {
  // First verify that we're logged out
  await screen.findByText(lockScreenText);

  apiMock.setAuthStatus({
    status: 'logged_in',
    user: mockSystemAdministratorUser(),
    sessionExpiresAt: mockSessionExpiresAt(),
    programmableCard: { status: 'no_card' },
  });
  await screen.findByText('Lock Machine');
}

export async function authenticateAsElectionManager(
  // oxlint-disable-next-line @typescript-eslint/no-shadow
  electionDefinition: ElectionDefinition,
  lockScreenText = 'VxCentralScan Locked',
  postAuthText = 'Lock Machine'
): Promise<void> {
  // First verify that we're logged out
  await screen.findByText(lockScreenText);

  apiMock.setAuthStatus({
    status: 'logged_in',
    user: mockElectionManagerUser({
      electionKey: constructElectionKey(electionDefinition.election),
    }),
    sessionExpiresAt: mockSessionExpiresAt(),
  });
  await screen.findByText(postAuthText);
}

test('renders without crashing', () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);

  render(<App apiClient={apiMock.apiClient} />);
});

test('shows lifetime sheet count in the info bar', async () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.setStatus(mockStatus({ lifetimeSheetsCounted: 1234 }));

  render(<App apiClient={apiMock.apiClient} />);
  await authenticateAsElectionManager(electionDefinition);
  await screen.findByText(hasTextAcrossElements('Lifetime Scans: 1,234'));
});

test('shows the ballot eject screen while a sheet needs review', async () => {
  const images = [
    {
      imageUrl: 'mock-front-image',
      ballotBounds: { x: 0, y: 0, width: 1700, height: 2200 },
    },
    {
      imageUrl: 'mock-back-image',
      ballotBounds: { x: 0, y: 0, width: 1700, height: 2200 },
    },
  ] as const;
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.setStatus(
    mockStatus(
      {},
      {
        state: 'needsReview',
        batchId: 'batch-id',
        sheetId: 'sheet-id',
        sheetsAboveCount: 0,
        reviewSheetCount: 1,
        isScanningRemainingSheets: false,
        uncountedSheetCount: 0,
        isFromManualPause: false,
      }
    )
  );
  apiMock.expectGetSheetForReview('sheet-id', {
    sheetInterpretation: { type: 'InvalidSheet', reason: { type: 'unknown' } },
    images: [...images],
  });

  render(<App apiClient={apiMock.apiClient} />);
  await authenticateAsElectionManager(
    electionDefinition,
    'VxCentralScan Locked',
    'Unreadable'
  );

  apiMock.setStatus(
    mockStatus(
      {},
      {
        state: 'needsReview',
        batchId: 'batch-id',
        sheetId: 'sheet-id-2',
        sheetsAboveCount: 0,
        reviewSheetCount: 1,
        isScanningRemainingSheets: false,
        uncountedSheetCount: 0,
        isFromManualPause: false,
      }
    )
  );
  apiMock.expectGetSheetForReview('sheet-id-2', {
    sheetInterpretation: {
      type: 'NeedsReviewSheet',
      reasons: [{ type: AdjudicationReason.BlankBallot }],
    },
    images: [...images],
  });
  await screen.findByRole('heading', { name: 'Blank Ballot' });

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getButton('Confirm Ballot Removed'));
  apiMock.setStatus(
    mockStatus(
      { batches: [mockBatch({ id: 'batch-id', endedAt: undefined })] },
      {
        state: 'paused',
        batchId: 'batch-id',
        pauseReason: {
          type: 'review',
          uncountedSheetCount: 0,
          isFromManualPause: false,
          doubleFed: false,
        },
      }
    )
  );
  await screen.findByText('A ballot required review');
});

test('a batch pauses when the tray empties, continues, and is saved', async () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);

  render(<App apiClient={apiMock.apiClient} />);
  await authenticateAsElectionManager(electionDefinition);
  await screen.findByText('Ready to Scan');

  const batch = mockBatch({
    id: 'a',
    label: 'Batch 1',
    count: 2,
    endedAt: undefined,
  });
  apiMock.expectScanBatch();
  await userEvent.click(screen.getButton('Start Scanning'));
  apiMock.setStatus(
    mockStatus({ batches: [batch] }, { state: 'scanning', batchId: 'a' })
  );
  await screen.findByText('Scanning');
  expect(screen.getByTestId('batch-sheet-count')).toHaveTextContent('2');

  apiMock.setStatus(
    mockStatus(
      { batches: [batch] },
      { state: 'paused', batchId: 'a', pauseReason: { type: 'tray-empty' } }
    )
  );
  await screen.findByText('Input tray empty');

  apiMock.expectResumeBatch();
  await userEvent.click(screen.getButton('Continue Scanning'));
  apiMock.setStatus(
    mockStatus(
      { batches: [{ ...batch, count: 3 }] },
      { state: 'scanning', batchId: 'a' }
    )
  );
  await screen.findByText('Scanning');
  expect(screen.getByTestId('batch-sheet-count')).toHaveTextContent('3');

  apiMock.setStatus(
    mockStatus(
      { batches: [{ ...batch, count: 3 }] },
      { state: 'paused', batchId: 'a', pauseReason: { type: 'tray-empty' } }
    )
  );
  await screen.findByText('Input tray empty');

  await userEvent.click(screen.getButton('Save Batch'));
  const modal = await screen.findByRole('alertdialog');
  apiMock.expectSaveBatch();
  await userEvent.click(within(modal).getButton('Save Batch'));
  apiMock.setStatus(
    mockStatus({
      batches: [{ ...batch, count: 3, endedAt: new Date(0).toISOString() }],
    })
  );
  await screen.findByText('Ready to Scan');
  await vi.waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  );

  await userEvent.click(screen.getByText('Batch History'));
  await screen.findByText('Batch 1');
  expect(screen.getByTestId('total-sheets')).toHaveTextContent('3');
});

test('clicking "Save CVRs" shows modal and makes a request to export', async () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.setStatus(
    mockStatus({
      batches: [mockBatch()],
    })
  );

  render(<App apiClient={apiMock.apiClient} />);
  await authenticateAsElectionManager(electionDefinition);
  apiMock.setUsbDriveStatus(mockUsbDriveStatus('mounted'));
  await userEvent.click(screen.getButton('Batch History'));
  await screen.findByRole('heading', { name: 'Batch History' });

  // wait for the config to load
  const saveButton = screen.getButton('Save CVRs');
  await vi.waitFor(() => expect(saveButton).toBeEnabled());
  await userEvent.click(saveButton);
  await screen.findByRole('alertdialog');
  apiMock.expectExportCastVoteRecords();
  await userEvent.click(await screen.findByText('Save'));
  await screen.findByText('CVRs Saved');
  await userEvent.click(screen.getByText('Close'));

  expect(screen.queryByRole('alertdialog')).toEqual(null);

  await userEvent.click(screen.getButton('Scan Ballots'));
  await screen.findByRole('heading', { name: 'Scan Ballots' });
});

test('deleting a batch removes it from the table', async () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);
  const batch1 = mockBatch({ id: 'a', label: 'Batch 1' });
  const batch2 = mockBatch({ id: 'b', label: 'Batch 2' });
  apiMock.setStatus(mockStatus({ batches: [batch1, batch2] }));

  render(<App apiClient={apiMock.apiClient} />);
  await authenticateAsElectionManager(electionDefinition);
  await userEvent.click(screen.getButton('Batch History'));
  await screen.findByRole('heading', { name: 'Batch History' });
  await screen.findByText('Batch 2');

  await userEvent.click(screen.getAllButtons('Delete')[1]!);
  const modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', { name: 'Delete ‘Batch 2’' });

  apiMock.expectDeleteBatch({ batchId: 'b' });
  apiMock.setStatus(mockStatus({ batches: [batch1] }));
  await userEvent.click(within(modal).getButton('Delete Batch'));

  await vi.waitFor(() =>
    expect(screen.queryByText('Batch 2')).not.toBeInTheDocument()
  );
  screen.getByText('Batch 1');

  await userEvent.click(screen.getButton('Scan Ballots'));
  await screen.findByRole('heading', { name: 'Scan Ballots' });
});

test('configuring election from usb election package works end to end', async () => {
  apiMock.expectGetImprintingStatus();
  apiMock.expectGetDoubleFeedEjectionStatus();
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(null);

  render(<App apiClient={apiMock.apiClient} />);
  await authenticateAsElectionManager(
    electionDefinition,
    'Insert an election manager card to configure VxCentralScan',
    'Insert a USB drive containing a configuration package'
  );
  expect(screen.queryByText('Test Ballot Mode')).not.toBeInTheDocument();

  // Insert USB drive
  expectConfigureFromElectionPackageOnUsbDrive();
  apiMock.setUsbDriveStatus(mockUsbDriveStatus('mounted'));

  await screen.findByRole('heading', { name: 'Scan Ballots' });

  screen.getByText('General Election');
  screen.getByText(/Franklin County/);
  screen.getByText(/State of Hamilton/);
  screen.getByText(hasTextAcrossElements('Machine ID: 0001'));
  screen.getByText(
    hasTextAcrossElements(
      `Election ID: ${formatElectionHashes(
        electionDefinition.ballotHash,
        'test-election-package-hash'
      )}`
    )
  );

  // Remove USB drive
  apiMock.setUsbDriveStatus(mockUsbDriveStatus('no_drive'));

  await userEvent.click(screen.getButton('Settings'));
  screen.getByRole('heading', { name: 'Settings' });
  await userEvent.click(screen.getButton('Unconfigure Machine'));
  await screen.findByRole('heading', { name: 'Unconfigure Machine' });

  const unconfigure = apiMock.expectUnconfigureDeferred({
    ignoreBackupRequirement: false,
  });
  apiMock.expectGetElectionRecord(null);
  apiMock.expectGetSystemSettings();
  apiMock.expectGetTestMode(true);
  apiMock.expectEjectUsbDrive();

  await userEvent.click(screen.getButton('Delete All Election Data'));
  screen.getByText('Unconfiguring Machine');
  unconfigure.resolve();
  await screen.findByText(
    'Insert a USB drive containing a configuration package'
  );
});

test('configures from an already-inserted USB drive in strict mode', async () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(null);
  apiMock.setAuthStatus({
    status: 'logged_in',
    user: mockElectionManagerUser({ electionKey }),
    sessionExpiresAt: mockSessionExpiresAt(),
  });
  apiMock.setUsbDriveStatus(mockUsbDriveStatus('mounted'));
  apiMock.apiClient.configureFromElectionPackageOnUsbDrive
    .expectCallWith()
    .resolves(err({ type: 'no_election_package' }));

  render(
    <React.StrictMode>
      <App apiClient={apiMock.apiClient} />
    </React.StrictMode>
  );

  await screen.findByText(
    'No configuration package found on the inserted USB drive. Save a configuration package in VxAdmin.'
  );
});

test('authentication works', async () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);

  render(<App apiClient={apiMock.apiClient} />);

  await screen.findByText('VxCentralScan Locked');

  // Disconnect card reader
  apiMock.setAuthStatus({
    status: 'logged_out',
    reason: 'no_card_reader',
  });
  await screen.findByText('Card Reader Not Detected');
  apiMock.setAuthStatus({
    status: 'logged_out',
    reason: 'machine_locked',
  });
  await screen.findByText('VxCentralScan Locked');

  // Insert an election manager card and enter the wrong PIN.
  apiMock.setAuthStatus({
    status: 'checking_pin',
    user: mockElectionManagerUser({ electionKey }),
  });
  await screen.findByText('Enter Card PIN');
  apiMock.expectCheckPin('111111');
  await userEvent.click(screen.getByText('1'));
  await userEvent.click(screen.getByText('1'));
  await userEvent.click(screen.getByText('1'));
  await userEvent.click(screen.getByText('1'));
  await userEvent.click(screen.getByText('1'));
  await userEvent.click(screen.getByText('1'));
  apiMock.setAuthStatus({
    status: 'checking_pin',
    user: mockElectionManagerUser({ electionKey }),
    wrongPinEnteredAt: new Date(),
  });
  await screen.findByText('Incorrect PIN. Please try again.');

  // Remove card and insert an invalid card, e.g. a pollworker card.
  apiMock.setAuthStatus({
    status: 'logged_out',
    reason: 'machine_locked',
  });
  await screen.findByText('VxCentralScan Locked');
  apiMock.setAuthStatus({
    status: 'logged_out',
    reason: 'user_role_not_allowed',
  });
  await screen.findByText('Invalid Card');
  apiMock.setAuthStatus({
    status: 'logged_out',
    reason: 'machine_locked',
  });

  // Insert election manager card and enter correct PIN.
  apiMock.setAuthStatus({
    status: 'checking_pin',
    user: mockElectionManagerUser({ electionKey }),
  });
  await screen.findByText('Enter Card PIN');
  apiMock.expectCheckPin('123456');
  await userEvent.click(screen.getByText('1'));
  await userEvent.click(screen.getByText('2'));
  await userEvent.click(screen.getByText('3'));
  await userEvent.click(screen.getByText('4'));
  await userEvent.click(screen.getByText('5'));
  await userEvent.click(screen.getByText('6'));

  // 'Remove Card' screen is shown after successful authentication.
  apiMock.setAuthStatus({
    status: 'remove_card',
    user: mockElectionManagerUser({ electionKey }),
    sessionExpiresAt: mockSessionExpiresAt(),
  });
  await screen.findByText('Remove card to unlock VxCentralScan');

  // Machine is unlocked when card removed
  apiMock.setAuthStatus({
    status: 'logged_in',
    user: mockElectionManagerUser({ electionKey }),
    sessionExpiresAt: mockSessionExpiresAt(),
  });
  await screen.findByRole('heading', { name: 'Scan Ballots' });

  // Lock the machine
  apiMock.expectLogOut();
  await userEvent.click(screen.getByText('Lock Machine'));
  apiMock.setAuthStatus({
    status: 'logged_out',
    reason: 'machine_locked',
  });
  await screen.findByText('VxCentralScan Locked');
});

test('system administrator can log in and unconfigure machine', async () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.expectGetUsbPortStatus();

  render(<App apiClient={apiMock.apiClient} />);

  await authenticateAsSystemAdministrator();

  expect(screen.queryByText('Test Ballot Mode')).not.toBeInTheDocument();
  const unconfigureMachineButton = screen.getButton('Unconfigure Machine');

  await userEvent.click(unconfigureMachineButton);
  const modal = await screen.findByRole('alertdialog');

  apiMock.expectUnconfigure({ ignoreBackupRequirement: true });
  apiMock.expectGetElectionRecord(null);
  apiMock.expectGetSystemSettings();
  apiMock.expectGetTestMode(true);
  await userEvent.click(within(modal).getButton('Delete All Election Data'));
  await vi.waitFor(() => {
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  }, 5000);
});

test('election settings are locked while a batch is open', async () => {
  apiMock.expectGetImprintingStatus();
  apiMock.expectGetDoubleFeedEjectionStatus();
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.setStatus(
    mockStatus(
      {
        canUnconfigure: true,
        batches: [mockBatch({ id: 'a', endedAt: undefined })],
      },
      { state: 'paused', batchId: 'a', pauseReason: { type: 'tray-empty' } }
    )
  );

  render(<App apiClient={apiMock.apiClient} />);
  await authenticateAsElectionManager(electionDefinition);
  await screen.findByText('Input tray empty');

  await userEvent.click(screen.getButton('Settings'));
  await screen.findByRole('heading', { name: 'Settings' });
  expect(screen.getButton('Unconfigure Machine')).toBeDisabled();
  screen.getByText(
    'You cannot change election settings while a batch is in progress.'
  );
});

test('system administrator cannot unconfigure while a batch is open', async () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.expectGetUsbPortStatus();
  apiMock.setStatus(
    mockStatus(
      {},
      { state: 'paused', batchId: 'a', pauseReason: { type: 'tray-empty' } }
    )
  );

  render(<App apiClient={apiMock.apiClient} />);
  await authenticateAsSystemAdministrator();

  await screen.findByText(
    'You cannot unconfigure this machine while a batch is in progress.'
  );
  expect(screen.getButton('Unconfigure Machine')).toBeDisabled();
});

test('election manager cannot auth onto machine with different election', async () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);

  render(<App apiClient={apiMock.apiClient} />);

  await screen.findByText('VxCentralScan Locked');
  apiMock.setAuthStatus({
    status: 'logged_out',
    reason: 'wrong_election',
    cardUserRole: 'election_manager',
  });
  await screen.findByText(
    'The inserted election manager card is programmed for another election and cannot be used to unlock this machine. ' +
      'Use a valid election manager or system administrator card.'
  );
});

test('error boundary', async () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);

  await suppressingConsoleOutput(async () => {
    render(<App apiClient={apiMock.apiClient} />);

    await authenticateAsElectionManager(electionDefinition);

    apiMock.apiClient.logOut.expectCallWith().throws(new Error('Whoa!'));
    await userEvent.click(screen.getByText('Lock Machine'));
    await screen.findByText('Something went wrong');
  });
});

test('battery display and alert', async () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.expectGetUsbPortStatus();

  render(<App apiClient={apiMock.apiClient} />);
  await authenticateAsSystemAdministrator();

  // initial battery level in nav bar
  await screen.findByText('100%');

  apiMock.setBatteryInfo({ level: 0.1, discharging: true });
  const warning = await screen.findByRole('alertdialog');
  within(warning).getByText('Low Battery');
  await userEvent.click(within(warning).getByText('Dismiss'));

  // updated battery level in nav bar
  await screen.findByText('10%');
});

test('invalid card copy when no election is configured', async () => {
  apiMock.expectGetTestMode(true);
  apiMock.expectGetElectionRecord(null);
  render(<App apiClient={apiMock.apiClient} />);

  await screen.findByText(
    'Insert an election manager card to configure VxCentralScan'
  );

  apiMock.setAuthStatus({
    status: 'logged_out',
    reason: 'user_role_not_allowed',
  });
  await screen.findByText('Use an election manager card.');
});
