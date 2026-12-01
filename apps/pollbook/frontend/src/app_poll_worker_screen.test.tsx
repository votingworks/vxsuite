import { describe, expect, test, beforeEach, afterEach, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import type { Voter, Election, ElectionDefinition } from '@votingworks/types';
import {
  electionFamousNames2021Fixtures,
  electionSimpleSinglePrecinctFixtures,
  readMultiPartyPrimaryElection,
  readMultiPartyPrimaryElectionDefinition,
} from '@votingworks/fixtures';
import type { VoterCheckInError } from '@votingworks/pollbook-backend';
import { act, render, screen, within } from '../test/react_testing_library.tsx';
import { App } from './app.tsx';
import {
  type ApiMock,
  createApiMock,
  createMockVoter,
} from '../test/mock_api_client.tsx';
import { AUTOMATIC_FLOW_STATE_RESET_DELAY_MS } from './globals.ts';
import {
  getMockAamvaDocument,
  getMockExactSearchParams,
} from '../test/aamva_fixtures.ts';
import { DEFAULT_QUERY_REFETCH_INTERVAL } from './api.ts';

let apiMock: ApiMock;
const famousNamesElection: Election =
  electionFamousNames2021Fixtures.readElection();
const famousNamesElectionDefinition: ElectionDefinition =
  electionFamousNames2021Fixtures.readElectionDefinition();
const precinct1 = famousNamesElection.precincts[0]!.id;

const singlePrecinctElectionDefinition: ElectionDefinition =
  electionSimpleSinglePrecinctFixtures.readElectionDefinition();
const singlePrecinct = singlePrecinctElectionDefinition.election.precincts[0]!;

const multiPartyPrimaryElectionDefinition: ElectionDefinition =
  readMultiPartyPrimaryElectionDefinition();
const multiPartyPrimaryElection: Election = readMultiPartyPrimaryElection();
const primaryPrecinct = multiPartyPrimaryElection.precincts[0]!;

describe('PollWorkerScreen', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.clearAllMocks();
    apiMock = createApiMock();
    apiMock.expectGetActiveAnomalies([]);
    apiMock.setElection(undefined);
  });

  afterEach(() => {
    apiMock.mockApiClient.assertComplete();
  });

  test('basic e2e check in flow works for general election', async () => {
    apiMock.expectGetDeviceStatuses();
    apiMock.authenticateAsPollWorker(famousNamesElection);
    apiMock.setElection(famousNamesElectionDefinition);
    apiMock.setIsAbsenteeMode(false);
    const { unmount } = render(<App apiClient={apiMock.mockApiClient} />);
    await screen.findByText('Connect printer to continue.');

    apiMock.setPrinterStatus(true);
    apiMock.setElection(
      famousNamesElectionDefinition,
      famousNamesElection.precincts[0]!.id
    );

    apiMock.expectGetCheckInCounts({ allMachines: 25, thisMachine: 5 });
    apiMock.expectGetScannedIdDocument();
    apiMock.expectSearchVotersNull({});
    vi.advanceTimersByTime(100);

    await vi.waitFor(() => screen.getByText('Total Check-Ins'));
    const total = screen.getByTestId('total-check-ins');
    within(total).getByText('25');
    const machine = screen.getByTestId('machine-check-ins');
    within(machine).getByText('5');

    apiMock.expectSearchVotersTooMany({ firstName: '', lastName: 'SM' }, 153);
    const lastNameInput = screen.getByLabelText('Last Name');
    await userEvent.type(lastNameInput, 'SM');
    await screen.findByText(
      'Voters matched: 153. Refine your search further to view results.'
    );

    const voter = createMockVoter('123', 'Abigail', 'Adams', precinct1);
    const voterWrongPrecinct = createMockVoter(
      '124',
      'Abigail',
      'Addams',
      famousNamesElection.precincts[1]!.id
    );

    apiMock.expectSearchVotersWithResults(
      { firstName: 'ABI', lastName: 'AD' },
      [voter, voterWrongPrecinct]
    );
    await userEvent.clear(lastNameInput);
    await userEvent.type(lastNameInput, 'AD');
    const firstNameInput = screen.getByLabelText('First Name');
    await userEvent.type(firstNameInput, 'ABI');
    const firstRow = await screen.findByTestId('voter-row#123');
    within(firstRow).getByText(/Adams, Abigail/i);
    within(firstRow).getByText(
      new RegExp(famousNamesElection.precincts[0]!.name, 'i')
    );
    const secondRow = await screen.findByTestId('voter-row#124');
    within(secondRow).getByText(/Addams, Abigail/i);
    within(secondRow).getByText(
      new RegExp(famousNamesElection.precincts[1]!.name, 'i')
    );
    const checkInButton = screen.getByTestId('check-in-button#123');
    const checkInButtonWrongPrecinct = screen.getByTestId(
      'check-in-button#124'
    );
    within(checkInButton).getByText('Start Check-In');
    within(checkInButtonWrongPrecinct).getByText('View Details');

    apiMock.expectGetVoter(voter);
    await userEvent.click(checkInButton);
    await screen.findByText('Confirm Voter Identity');

    const confirmButton = screen.getByText('Confirm Check-In');
    apiMock.expectCheckInVoter(voter, 'NOT_APPLICABLE');
    apiMock.expectGetVoter(voter);
    await userEvent.click(confirmButton);
    await screen.findByText('Voter Checked In');

    apiMock.expectSearchVotersWithResults({ firstName: '', lastName: '' }, []);
    act(() => {
      vi.advanceTimersByTime(AUTOMATIC_FLOW_STATE_RESET_DELAY_MS);
    });
    expect(screen.queryByText('Voter Checked In')).toBeNull();

    unmount();
  });

  test('primary election happy path e2e flow with party selection', async () => {
    apiMock.expectGetDeviceStatuses();
    apiMock.setPrinterStatus(true);
    apiMock.setIsAbsenteeMode(false);
    apiMock.authenticateAsPollWorker(multiPartyPrimaryElection);
    apiMock.setElection(
      multiPartyPrimaryElectionDefinition,
      multiPartyPrimaryElection.precincts[0]!.id
    );
    apiMock.expectGetScannedIdDocument();
    apiMock.expectSearchVotersNull({});
    apiMock.expectGetCheckInCounts({ allMachines: 25, thisMachine: 5 });

    const { unmount } = render(<App apiClient={apiMock.mockApiClient} />);
    const voter = createMockVoter(
      '123',
      'Abigail',
      'Adams',
      primaryPrecinct.id
    );

    await vi.waitFor(() => {
      screen.getByRole('heading', { name: 'Voter Check-In' });
    });

    apiMock.expectSearchVotersWithResults(
      { firstName: 'ABI', lastName: 'AD' },
      [voter]
    );

    const lastNameInput = screen.getByLabelText('Last Name');
    await userEvent.type(lastNameInput, 'AD');
    const firstNameInput = screen.getByLabelText('First Name');
    await userEvent.type(firstNameInput, 'ABI');

    const firstRow = await screen.findByTestId('voter-row#123');
    within(firstRow).getByText(/Adams, Abigail/i);
    within(firstRow).getByText(
      new RegExp(multiPartyPrimaryElection.precincts[0]!.name, 'i')
    );
    const checkInButton = screen.getByTestId('check-in-button#123');
    within(checkInButton).getByText('Start Check-In');

    // Start check-in flow for voter
    apiMock.expectGetVoter(voter);
    await userEvent.click(checkInButton);
    await screen.findByRole('heading', { name: 'Confirm Voter Identity' });

    // Confirm Identity button should advance to Select Party screen
    const confirmIdentityButton = screen.getButton('Confirm Identity');
    await userEvent.click(confirmIdentityButton);

    await screen.findByRole('heading', { name: 'Select Party' });

    // Back button should return to Confirm Identity screen
    await userEvent.click(screen.getButton('Back'));
    await screen.findByRole('heading', { name: 'Confirm Voter Identity' });

    // Go forward again to Select Party screen
    await userEvent.click(screen.getButton('Confirm Identity'));
    const confirmCheckInButton = screen.getButton('Confirm Check-In');

    // Can't confirm check-in without party selection
    expect(confirmCheckInButton).toBeDisabled();
    await userEvent.click(screen.getButton('Democratic'));
    expect(confirmCheckInButton).not.toBeDisabled();

    // Can check in once a party is selected
    apiMock.expectCheckInVoter(voter, 'DEM');
    apiMock.expectGetVoter(voter);
    await userEvent.click(confirmCheckInButton);
    await screen.findByText('Voter Checked In');

    apiMock.expectSearchVotersWithResults({ firstName: '', lastName: '' }, []);
    act(() => {
      vi.advanceTimersByTime(AUTOMATIC_FLOW_STATE_RESET_DELAY_MS);
    });
    expect(screen.queryByText('Voter Checked In')).toBeNull();

    unmount();
  });

  test('single precinct election does not show precinct name', async () => {
    apiMock.expectGetDeviceStatuses();
    apiMock.authenticateAsPollWorker(singlePrecinctElectionDefinition.election);
    apiMock.setElection(singlePrecinctElectionDefinition, singlePrecinct.id);
    apiMock.setPrinterStatus(true);
    apiMock.setIsAbsenteeMode(false);
    apiMock.expectGetScannedIdDocument();
    apiMock.expectSearchVotersNull({});
    apiMock.expectGetCheckInCounts({ allMachines: 25, thisMachine: 5 });
    const { unmount } = render(<App apiClient={apiMock.mockApiClient} />);

    await vi.waitFor(() => screen.getByText('Total Check-Ins'));
    const total = screen.getByTestId('total-check-ins');
    within(total).getByText('25');
    const machine = screen.getByTestId('machine-check-ins');
    within(machine).getByText('5');

    const voter = createMockVoter('123', 'Abigail', 'Adams', singlePrecinct.id);

    apiMock.expectSearchVotersWithResults(
      { firstName: 'ABI', lastName: 'AD' },
      [voter]
    );
    const lastNameInput = screen.getByLabelText('Last Name');
    await userEvent.clear(lastNameInput);
    await userEvent.type(lastNameInput, 'AD');
    const firstNameInput = screen.getByLabelText('First Name');
    await userEvent.type(firstNameInput, 'ABI');
    const firstRow = await vi.waitFor(() =>
      screen.getByTestId('voter-row#123')
    );
    within(firstRow).getByText(/Adams, Abigail/i);

    expect(
      within(firstRow).queryByText(new RegExp(singlePrecinct.name, 'i'))
    ).toBeNull();

    unmount();
  });

  test('scanning an ID for a checked-in voter does not advance to the check-in page', async () => {
    apiMock.expectGetDeviceStatuses();
    apiMock.authenticateAsPollWorker(famousNamesElection);
    apiMock.setElection(famousNamesElectionDefinition);
    apiMock.setPrinterStatus(true);
    apiMock.setIsAbsenteeMode(false);
    apiMock.setElection(
      famousNamesElectionDefinition,
      famousNamesElection.precincts[0]!.id
    );
    apiMock.expectGetCheckInCounts({ allMachines: 25, thisMachine: 5 });
    apiMock.expectGetScannedIdDocument();
    apiMock.expectSearchVotersNull({});

    // Render empty voter search screen
    const { unmount } = render(<App apiClient={apiMock.mockApiClient} />);
    await vi.waitFor(() => screen.getByText('Voter Check-In'));

    const mockAamvaDocument = getMockAamvaDocument();
    const mockSearchParams = getMockExactSearchParams({ ignoreSuffix: true });

    const mockVoter: Voter = {
      ...createMockVoter(
        '123',
        mockAamvaDocument.firstName,
        mockAamvaDocument.lastName,
        precinct1
      ),
      middleName: mockAamvaDocument.middleName,
      suffix: mockAamvaDocument.nameSuffix,
      checkIn: {
        identificationMethod: { type: 'default' },
        timestamp: new Date().toISOString(),
        isAbsentee: false,
        machineId: 'machine-01',
        receiptNumber: 1,
        ballotParty: 'NOT_APPLICABLE',
      },
    };

    // API returns a new barcode scan so we expect search and the getVoter endpoint
    // to be queried with the new voter
    apiMock.expectGetScannedIdDocument(mockAamvaDocument);

    // Set up expectation for search with extracted parameters after the timer
    apiMock.expectSearchVotersWithResultsToChangeFromEmpty(
      {},
      mockSearchParams,
      [mockVoter]
    );
    await act(() => vi.advanceTimersByTime(DEFAULT_QUERY_REFETCH_INTERVAL));

    // Expect voter search list to be rendered
    await screen.findByText('Voters matched: 1');
    await screen.findByText('Checked In');

    unmount();
  });

  interface IdStateTestInterface {
    usState: string;
    expectedOutOfStateString?: string;
  }
  const idStateTests: IdStateTestInterface[] = [
    { usState: 'NH' },
    { usState: 'MA', expectedOutOfStateString: 'MA - Massachusetts' },
  ];

  test.each(idStateTests)(
    'scanning an ID from $usState with a single voter match redirects to check-in screen',
    async ({ usState, expectedOutOfStateString }) => {
      apiMock.authenticateAsPollWorker(famousNamesElection);
      apiMock.setElection(famousNamesElectionDefinition);
      apiMock.setPrinterStatus(true);
      apiMock.setIsAbsenteeMode(false);
      apiMock.setElection(
        famousNamesElectionDefinition,
        famousNamesElection.precincts[0]!.id
      );
      apiMock.expectGetCheckInCounts({ allMachines: 25, thisMachine: 5 });
      apiMock.expectGetScannedIdDocument();
      apiMock.expectSearchVotersNull({});

      // Render empty voter search screen
      const { unmount } = render(<App apiClient={apiMock.mockApiClient} />);
      await vi.waitFor(() => screen.getByText('Voter Check-In'));

      const mockAamvaDocument = getMockAamvaDocument({
        issuingJurisdiction: usState,
      });
      const mockSearchParams = getMockExactSearchParams({ ignoreSuffix: true });

      const mockVoter: Voter = {
        ...createMockVoter(
          '123',
          mockAamvaDocument.firstName,
          mockAamvaDocument.lastName,
          precinct1
        ),
        middleName: mockAamvaDocument.middleName,
        suffix: mockAamvaDocument.nameSuffix,
      };

      // API returns a new barcode scan so we expect search and the getVoter endpoint
      // to be queried with the new voter
      apiMock.expectGetScannedIdDocument(mockAamvaDocument);

      // Set up expectation for search with extracted parameters after the timer
      apiMock.expectSearchVotersWithResultsToChangeFromEmpty(
        {},
        mockSearchParams,
        [mockVoter]
      );
      apiMock.expectGetVoter(mockVoter);
      await act(() => vi.advanceTimersByTime(DEFAULT_QUERY_REFETCH_INTERVAL));

      // Expect voter check-in screen to be rendered
      await screen.findByRole('heading', { name: 'Confirm Voter Identity' });

      // Out-of-state IDs should have the OOS checkbox checked and show what state the ID was issued by
      if (expectedOutOfStateString) {
        const checkbox = await screen.findByRole('checkbox', {
          name: 'Out-of-State ID',
        });
        expect(checkbox).toBeChecked();
        await screen.findByText(expectedOutOfStateString);
      }

      unmount();
    }
  );

  for (const testCase of [
    {
      error: 'already_checked_in' as VoterCheckInError,
      expectedMessage: 'Voter Already Checked In',
    },
    {
      error: 'undeclared_voter_missing_ballot_party' as VoterCheckInError,
      expectedMessage: 'Undeclared Primary Voters Must Choose a Party Ballot',
    },
    {
      error: 'unknown_voter_party' as VoterCheckInError,
      expectedMessage: 'Voter Has No Declared Party',
    },
  ]) {
    test(`check in flow handles ${testCase.error} error path`, async () => {
      apiMock.expectGetDeviceStatuses();
      apiMock.authenticateAsPollWorker(famousNamesElection);
      apiMock.setElection(famousNamesElectionDefinition, precinct1);
      const { unmount } = render(<App apiClient={apiMock.mockApiClient} />);
      await screen.findByText('Connect printer to continue.');

      apiMock.setPrinterStatus(true);
      apiMock.setIsAbsenteeMode(false);
      apiMock.expectGetCheckInCounts({ allMachines: 25, thisMachine: 5 });
      apiMock.expectSearchVotersNull({});
      apiMock.expectGetScannedIdDocument();

      await vi.waitFor(async () => await screen.findByText('Total Check-Ins'));
      const total = screen.getByTestId('total-check-ins');
      within(total).getByText('25');
      const machine = screen.getByTestId('machine-check-ins');
      within(machine).getByText('5');

      apiMock.expectSearchVotersTooMany({ firstName: '', lastName: 'SM' }, 153);
      const lastNameInput = screen.getByLabelText('Last Name');
      await userEvent.type(lastNameInput, 'SM');
      await screen.findByText(
        'Voters matched: 153. Refine your search further to view results.'
      );

      const voter = createMockVoter('123', 'Abigail', 'Adams', precinct1);

      apiMock.expectSearchVotersWithResults(
        { firstName: 'ABI', lastName: 'AD' },
        [voter]
      );
      await userEvent.clear(lastNameInput);
      await userEvent.type(lastNameInput, 'AD');
      const firstNameInput = screen.getByLabelText('First Name');
      await userEvent.type(firstNameInput, 'ABI');
      await screen.findByText(/Adams, Abigail/i);
      const checkInButton = screen.getByTestId('check-in-button#123');
      within(checkInButton).getByText('Start Check-In');

      apiMock.expectGetVoter(voter);
      await userEvent.click(checkInButton);
      await screen.findByText('Confirm Voter Identity');

      const confirmButton = screen.getByText('Confirm Check-In');
      apiMock.expectCheckInVoterError(voter, testCase.error, 'NOT_APPLICABLE');
      await userEvent.click(confirmButton);
      await screen.findByText(testCase.expectedMessage);

      unmount();
    });
  }
});
