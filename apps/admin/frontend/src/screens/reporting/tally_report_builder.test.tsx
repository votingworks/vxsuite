import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readElectionTwoPartyPrimaryDefinition } from '@votingworks/fixtures';
import { DEFAULT_SYSTEM_SETTINGS } from '@votingworks/types';
import { userEvent } from '@testing-library/user-event';
import {
  type ApiMock,
  createApiMock,
} from '../../../test/helpers/mock_api_client.ts';
import { renderInAppContext } from '../../../test/render_in_app_context.tsx';
import { TallyReportBuilder } from './tally_report_builder.tsx';
import { screen, within } from '../../../test/react_testing_library.tsx';
import {
  canonicalizeFilter,
  canonicalizeGroupBy,
} from '../../utils/reporting.ts';

const electionTwoPartyPrimaryDefinition =
  readElectionTwoPartyPrimaryDefinition();

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
  apiMock.setPrinterStatus({ connected: true });
});

afterEach(() => {
  apiMock.assertComplete();
});

test('happy path', async () => {
  const electionDefinition = electionTwoPartyPrimaryDefinition;

  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.expectGetScannerBatches([]);
  apiMock.expectGetSystemSettings();
  renderInAppContext(<TallyReportBuilder />, {
    electionDefinition,
    apiMock,
  });

  expect(screen.getButton('Generate Report')).toBeDisabled();
  expect(screen.getButton('Print Report')).toBeDisabled();
  expect(screen.queryByText('Report Options')).not.toBeInTheDocument();

  // Add Filter
  await userEvent.click(screen.getByText('Add Filter'));
  await userEvent.click(screen.getByLabelText('Select New Filter Type'));
  await userEvent.click(
    within(screen.getByTestId('filter-editor')).getByText('Voting Method')
  );
  screen.getByText('is');
  await userEvent.click(screen.getByLabelText('Select Filter Values'));
  await userEvent.click(screen.getByText('Absentee'));

  await vi.waitFor(() => {
    expect(screen.getButton('Generate Report')).toBeEnabled();
  });
  expect(screen.getButton('Print Report')).toBeDisabled();

  // Add Group By
  const precinctCheckbox = screen.getByRole('checkbox', { name: 'Precinct' });
  await userEvent.click(precinctCheckbox);
  expect(precinctCheckbox).toBeChecked();

  // Load Preview
  apiMock.expectGetTallyReportPreview({
    reportSpec: {
      filter: canonicalizeFilter({
        votingMethods: ['absentee'],
      }),
      groupBy: canonicalizeGroupBy({
        groupByPrecinct: true,
      }),
    },
    pdfContent: 'Absentee Ballot Tally Report Mock Preview',
  });
  await userEvent.click(screen.getButton('Generate Report'));
  await screen.findByText('Absentee Ballot Tally Report Mock Preview');

  // Change Report Parameters
  await userEvent.click(screen.getByLabelText('Remove Absentee'));
  await userEvent.click(screen.getByLabelText('Select Filter Values'));
  await userEvent.click(
    within(screen.getByTestId('filter-editor')).getByText('Precinct')
  );

  // Refresh Preview
  apiMock.expectGetTallyReportPreview({
    reportSpec: {
      filter: canonicalizeFilter({
        votingMethods: ['precinct'],
      }),
      groupBy: canonicalizeGroupBy({
        groupByPrecinct: true,
      }),
    },
    pdfContent: 'Precinct Ballot Tally Report Mock Preview',
  });
  await userEvent.click(screen.getButton('Generate Report'));

  await screen.findByText('Precinct Ballot Tally Report Mock Preview');
});

test('grouping by polling place', async () => {
  const electionDefinition = electionTwoPartyPrimaryDefinition;

  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.expectGetScannerBatches([]);
  apiMock.expectGetSystemSettings();
  renderInAppContext(<TallyReportBuilder />, {
    electionDefinition,
    apiMock,
  });

  const pollingPlaceCheckbox = screen.getByRole('checkbox', {
    name: 'Polling Place',
  });
  await userEvent.click(pollingPlaceCheckbox);
  expect(pollingPlaceCheckbox).toBeChecked();

  apiMock.expectGetTallyReportPreview({
    reportSpec: {
      filter: {},
      groupBy: canonicalizeGroupBy({ groupByPollingPlace: true }),
    },
    pdfContent: 'Tally Report by Polling Place Mock Preview',
  });
  await userEvent.click(screen.getButton('Generate Report'));
  await screen.findByText('Tally Report by Polling Place Mock Preview');
});

test('redaction option', async () => {
  const electionDefinition = electionTwoPartyPrimaryDefinition;

  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.expectGetScannerBatches([]);
  apiMock.expectGetSystemSettings({
    ...DEFAULT_SYSTEM_SETTINGS,
    tallyReportMinimumBallotCount: 20,
    redactTallyReportsBelowMinimumBallotCount: true,
  });
  renderInAppContext(<TallyReportBuilder />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Report Options');
  const redactCheckbox = screen.getByRole('checkbox', {
    name: 'Redact results with fewer than 20 ballots',
  });
  expect(redactCheckbox).toBeChecked();

  await userEvent.click(screen.getByRole('checkbox', { name: 'Precinct' }));
  const groupBy = canonicalizeGroupBy({ groupByPrecinct: true });

  apiMock.expectGetTallyReportPreview({
    reportSpec: { filter: {}, groupBy },
    pdfContent: 'Redacted Mock Preview',
  });
  await userEvent.click(screen.getButton('Generate Report'));
  await screen.findByText('Redacted Mock Preview');

  await userEvent.click(redactCheckbox);
  expect(redactCheckbox).not.toBeChecked();
  apiMock.expectGetTallyReportPreview({
    reportSpec: { filter: {}, groupBy, skipRedaction: true },
    pdfContent: 'Unredacted Mock Preview',
  });
  await userEvent.click(screen.getButton('Generate Report'));
  await screen.findByText('Unredacted Mock Preview');
});

test('redaction option uses default minimum ballot count', async () => {
  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.expectGetScannerBatches([]);
  apiMock.expectGetSystemSettings({
    ...DEFAULT_SYSTEM_SETTINGS,
    redactTallyReportsBelowMinimumBallotCount: true,
  });
  renderInAppContext(<TallyReportBuilder />, {
    electionDefinition: electionTwoPartyPrimaryDefinition,
    apiMock,
  });

  await screen.findByRole('checkbox', {
    name: 'Redact results with fewer than 10 ballots',
  });
});

test('redaction option with a minimum of one ballot', async () => {
  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.expectGetScannerBatches([]);
  apiMock.expectGetSystemSettings({
    ...DEFAULT_SYSTEM_SETTINGS,
    tallyReportMinimumBallotCount: 1,
    redactTallyReportsBelowMinimumBallotCount: true,
  });
  renderInAppContext(<TallyReportBuilder />, {
    electionDefinition: electionTwoPartyPrimaryDefinition,
    apiMock,
  });

  await screen.findByRole('checkbox', {
    name: 'Redact results with fewer than 1 ballot',
  });
});
