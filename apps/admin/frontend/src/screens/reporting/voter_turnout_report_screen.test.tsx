import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMemoryHistory } from 'history';
import { readElectionTwoPartyPrimaryDefinition } from '@votingworks/fixtures';
import { userEvent } from '@testing-library/user-event';
import { ok } from '@votingworks/basics';
import { mockUsbDriveStatus } from '@votingworks/ui';
import { renderInAppContext } from '../../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../../test/helpers/mock_api_client.ts';
import {
  TITLE,
  VoterTurnoutReportScreen,
} from './voter_turnout_report_screen.tsx';
import { screen, within } from '../../../test/react_testing_library.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
});

const electionDefinition = readElectionTwoPartyPrimaryDefinition();

test('renders report preview and heading', async () => {
  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.setPrinterStatus({ connected: true });
  apiMock.expectGetVoterTurnoutReportPreview('Mock Voter Turnout Report');
  renderInAppContext(<VoterTurnoutReportScreen />, {
    electionDefinition,
    apiMock,
    usbDriveStatus: mockUsbDriveStatus('mounted'),
  });

  await screen.findByText('Mock Voter Turnout Report');
  await screen.findByRole('heading', { name: TITLE });
  expect(screen.getByRole('link', { name: 'Reports' })).toHaveAttribute(
    'href',
    '/reports'
  );
});

test('print report', async () => {
  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.setPrinterStatus({ connected: true });
  apiMock.expectGetVoterTurnoutReportPreview('Mock Voter Turnout Report');
  renderInAppContext(<VoterTurnoutReportScreen />, {
    electionDefinition,
    apiMock,
    usbDriveStatus: mockUsbDriveStatus('mounted'),
  });

  await screen.findByText('Mock Voter Turnout Report');

  apiMock.apiClient.printVoterTurnoutReport.expectCallWith().resolves();
  await userEvent.click(screen.getButton('Print Report'));
  await vi.runOnlyPendingTimersAsync();
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

test('export report PDF', async () => {
  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.setPrinterStatus({ connected: true });
  apiMock.expectGetVoterTurnoutReportPreview('Mock Voter Turnout Report');
  renderInAppContext(<VoterTurnoutReportScreen />, {
    electionDefinition,
    apiMock,
    usbDriveStatus: mockUsbDriveStatus('mounted'),
  });

  await screen.findByText('Mock Voter Turnout Report');

  vi.setSystemTime(new Date('2021-01-01T00:00:00'));
  apiMock.apiClient.exportVoterTurnoutReportPdf
    .expectCallWith({
      filename:
        'unofficial-full-election-voter-turnout-report__2021-01-01_00-00-00.pdf',
    })
    .resolves(ok([]));
  await userEvent.click(screen.getButton('Export Report PDF'));
  const exportModal = await screen.findByRole('alertdialog');
  await userEvent.click(within(exportModal).getButton('Save'));
  await screen.findByText('Voter Turnout Report Saved');
  await userEvent.click(within(exportModal).getButton('Close'));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

test('shows warning and disables actions when PDF is too large', async () => {
  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.setPrinterStatus({ connected: true });
  apiMock.apiClient.getVoterTurnoutReportPreview.expectCallWith().resolves({
    pdf: undefined,
    warning: { type: 'content-too-large' },
  });
  renderInAppContext(<VoterTurnoutReportScreen />, {
    electionDefinition,
    apiMock,
    usbDriveStatus: mockUsbDriveStatus('mounted'),
  });

  await screen.findByRole('heading', { name: TITLE });
  await screen.findByText('This report is too large to export.');
  for (const buttonLabel of ['Print Report', 'Export Report PDF']) {
    expect(screen.getButton(buttonLabel)).toBeDisabled();
  }
});

test('links to editing registered voters', async () => {
  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.setPrinterStatus({ connected: true });
  apiMock.expectGetVoterTurnoutReportPreview('Mock Voter Turnout Report');
  const history = createMemoryHistory({
    initialEntries: ['/reports/voter-turnout'],
  });
  renderInAppContext(<VoterTurnoutReportScreen />, {
    electionDefinition,
    apiMock,
    history,
    usbDriveStatus: mockUsbDriveStatus('mounted'),
  });

  await screen.findByText('Mock Voter Turnout Report');
  await userEvent.click(screen.getButton('Edit Registered Voters'));
  expect(history.location.pathname).toEqual('/reports/voter-turnout/edit');
});

test('disables editing registered voters once results are official', async () => {
  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.setPrinterStatus({ connected: true });
  apiMock.expectGetVoterTurnoutReportPreview('Mock Voter Turnout Report');
  renderInAppContext(<VoterTurnoutReportScreen />, {
    electionDefinition,
    apiMock,
    isOfficialResults: true,
    usbDriveStatus: mockUsbDriveStatus('mounted'),
  });

  await screen.findByText('Mock Voter Turnout Report');
  expect(screen.getButton('Edit Registered Voters')).toBeDisabled();
});
