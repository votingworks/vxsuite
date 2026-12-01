import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import {
  mockElectionManagerUser,
  hasTextAcrossElements,
} from '@votingworks/test-utils';
import { mockBaseLogger } from '@votingworks/logging';
import {
  constructElectionKey,
  type ElectionDefinition,
  getContestDistrictName,
  getPrecinctById,
  pollingPlaceBallotStyles,
} from '@votingworks/types';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import { assertDefined } from '@votingworks/basics';
import {
  render,
  screen,
  waitFor,
  within,
} from '../test/react_testing_library.tsx';
import { App } from './app.tsx';
import { withMarkup } from '../test/helpers/with_markup.ts';
import {
  presidentContest,
  countyCommissionersContest,
  measure102Contest,
  voterContests,
} from '../test/helpers/election.ts';
import {
  type ApiMock,
  createApiMock,
} from '../test/helpers/mock_api_client.tsx';
import { configureFromUsbThenRemove } from '../test/helpers/election_package.ts';

const electionGeneralDefinition = readElectionGeneralDefinition();

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
  });
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

vi.setConfig({
  testTimeout: 60_000,
});

// [TODO] Move to browser integration test.
test('MarkAndPrint end-to-end flow', async () => {
  const logger = mockBaseLogger({ fn: vi.fn });

  const electionDefinition: ElectionDefinition = {
    ...electionGeneralDefinition,
    election: {
      ...electionGeneralDefinition.election,
      seal: '<svg>seal</svg', // Make debug outputs less noisy.
    },
  };
  const { election } = electionDefinition;
  const electionKey = constructElectionKey(electionDefinition.election);

  apiMock.expectGetMachineConfig({
    screenOrientation: 'portrait',
  });
  const expectedBallotHash = electionDefinition.ballotHash.substring(0, 10);
  apiMock.expectGetSystemSettings();
  apiMock.expectGetElectionRecord(null);
  apiMock.expectGetElectionState();
  render(<App logger={logger} apiClient={apiMock.mockApiClient} />);
  const getByTextWithMarkup = withMarkup(screen.getByText);
  const findByTextWithMarkup = withMarkup(screen.findByText);

  // Default Unconfigured
  await screen.findByText(
    'Insert an election manager card to configure VxMark'
  );

  // ---------------

  // Insert election manager card and enter incorrect PIN
  apiMock.setAuthStatus({
    status: 'checking_pin',
    user: mockElectionManagerUser({ electionKey }),
  });
  await screen.findByText('Enter Card PIN');
  apiMock.mockApiClient.checkPin.expectCallWith({ pin: '111111' }).resolves();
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

  // Enter correct PIN
  apiMock.mockApiClient.checkPin.expectCallWith({ pin: '123456' }).resolves();
  await userEvent.click(screen.getByText('1'));
  await userEvent.click(screen.getByText('2'));
  await userEvent.click(screen.getByText('3'));
  await userEvent.click(screen.getByText('4'));
  await userEvent.click(screen.getByText('5'));
  await userEvent.click(screen.getByText('6'));
  apiMock.setAuthStatusElectionManagerLoggedIn(electionDefinition);
  apiMock.expectGetUsbPortStatus();

  // Configure with USB
  await configureFromUsbThenRemove(apiMock, screen, electionDefinition);
  await screen.findByText('Election Manager Menu');

  // Remove card and expect not configured because polling place not selected
  apiMock.setAuthStatusLoggedOut();
  await screen.findByText(
    'Insert an election manager card to select a polling place.'
  );

  // ---------------

  // Configure election with election manager card
  apiMock.setAuthStatusElectionManagerLoggedIn(electionDefinition);
  await screen.findByLabelText(/select a polling place/i);
  screen.queryByText(`Election ID: ${expectedBallotHash}`);
  screen.queryByText('Machine ID: 000');

  // Select polling place
  screen.getByText('State of Hamilton');

  const [pollingPlace] = assertDefined(election.pollingPlaces);
  apiMock.mockApiClient.setPollingPlaceId
    .expectCallWith({ id: pollingPlace!.id })
    .resolves();
  apiMock.expectGetElectionState({ pollingPlaceId: pollingPlace!.id });

  await userEvent.click(screen.getByText(/select a polling place/i));
  await userEvent.click(screen.getByText(pollingPlace!.name));

  await waitFor(apiMock.mockApiClient.assertComplete);
  await within(screen.getByTestId('electionInfoBar')).findByText(
    pollingPlace!.name,
    { exact: false }
  );

  apiMock.expectSetTestMode(false);
  apiMock.expectGetElectionState({
    isTestMode: false,
  });
  await userEvent.click(
    screen.getByRole('option', {
      name: 'Official Ballot Mode',
      selected: false,
    })
  );
  await screen.findByRole('option', {
    name: 'Official Ballot Mode',
    selected: true,
  });

  // Remove card
  apiMock.setAuthStatusLoggedOut();
  await screen.findByText('Polls Closed');
  screen.getByText('Insert a poll worker card to open.');

  // ---------------

  // Using an invalid poll worker card shows an error
  apiMock.setAuthStatus({
    status: 'logged_out',
    reason: 'wrong_election',
    cardUserRole: 'poll_worker',
  });
  await screen.findByText('Invalid Card');
  screen.getByText(
    /The inserted poll worker card is programmed for another election and cannot be used to unlock this machine./
  );
  screen.getByText(/Remove the card to continue./);
  apiMock.setAuthStatusLoggedOut();

  // ---------------

  // Open polls with poll worker card
  apiMock.setAuthStatusPollWorkerLoggedIn(electionDefinition);
  apiMock.expectSetPollsState('polls_open');
  apiMock.expectGetElectionState({ pollsState: 'polls_open' });
  await userEvent.click(await screen.findByText('Open Polls'));
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getButton('Open Polls')
  );
  await screen.findButton('Close Polls');

  // Remove card
  apiMock.setAuthStatusLoggedOut();

  // ---------------

  // Complete Voter Happy Path

  const ballotStyleId = pollingPlaceBallotStyles(election, pollingPlace!)[0]!
    .id;
  const [precinctId] = Object.keys(pollingPlace!.precincts);
  const precinct = assertDefined(
    getPrecinctById({ election, precinctId: precinctId! })
  );

  // Start voter session
  apiMock.setAuthStatusPollWorkerLoggedIn(electionDefinition);
  apiMock.mockApiClient.startCardlessVoterSession
    .expectCallWith({ ballotStyleId, precinctId: precinctId! })
    .resolves();

  await userEvent.click(await screen.findButton(precinct.name));
  await waitFor(apiMock.mockApiClient.assertComplete);

  apiMock.setAuthStatusPollWorkerLoggedIn(electionDefinition, {
    cardlessVoterUserParams: { ballotStyleId, precinctId: precinctId! },
  });
  apiMock.setAuthStatusCardlessVoterLoggedIn({
    ballotStyleId,
    precinctId: precinctId!,
  });

  await findByTextWithMarkup('Number of contests on your ballot: 20');
  screen.getByText(precinct.name, { exact: false });

  // Start Voting
  await userEvent.click(screen.getByText('Start Voting'));

  // Advance through every contest
  for (let i = 0; i < voterContests.length; i += 1) {
    const { title } = voterContests[i]!;

    await screen.findByRole('heading', { name: title });

    // Vote for candidate contest
    if (title === presidentContest.title) {
      await userEvent.click(
        screen.getByText(presidentContest.candidates[0]!.name)
      );
    }

    // Vote for yesno contest
    else if (title === measure102Contest.title) {
      await userEvent.click(
        within(screen.getByTestId('contest-choices')).getByText('Yes')
      );
    }

    await userEvent.click(screen.getByText('Next'));
  }

  // Review Screen
  await screen.findByText('Review Your Votes');

  // Check for votes
  screen.getByText(presidentContest.candidates[0]!.name);
  within(
    screen.getByRole('heading', { name: new RegExp(measure102Contest.title) })
      .parentElement!
  ).getByText('Yes');

  // Change "County Commissioners" Contest
  await userEvent.click(
    getByTextWithMarkup(
      `${getContestDistrictName(
        electionDefinition.election,
        countyCommissionersContest
      )}${countyCommissionersContest.title}`
    )
  );
  await screen.findByText(
    hasTextAcrossElements(/votes remaining in this contest: 4/i)
  );

  // Select first candidate
  await userEvent.click(
    screen.getByText(countyCommissionersContest.candidates[0]!.name)
  );
  await userEvent.click(
    screen.getByText(countyCommissionersContest.candidates[1]!.name)
  );

  // Back to Review screen
  await userEvent.click(screen.getByText('Review'));
  await screen.findByText('Review Your Votes');
  screen.getByText(countyCommissionersContest.candidates[0]!.name);
  screen.getByText(countyCommissionersContest.candidates[1]!.name);
  screen.getByText(hasTextAcrossElements(/number of unused votes: 2/i));

  // Print Screen
  apiMock.expectPrintBallot({
    ballotStyleId: '12',
    precinctId: '23',
    votes: {
      [presidentContest.id]: [presidentContest.candidates[0]!],
      [measure102Contest.id]: [measure102Contest.options[0].id],
      [countyCommissionersContest.id]:
        countyCommissionersContest.candidates.slice(0, 2),
    },
  });
  apiMock.expectGetElectionState({ ballotsPrintedCount: 1 });
  apiMock.setPrintJobStatus({ outcome: 'in-progress' });
  await userEvent.click(screen.getByText(/Print My ballot/i));
  await screen.findByText(/Printing Your Ballot/i);
  apiMock.setPrintJobStatus({ outcome: 'sent-to-printer' });

  // The session ends once the job reaches the printer
  await screen.findByText('You’re Almost Done');
  apiMock.mockApiClient.endCardlessVoterSession.expectCallWith().resolves();
  await userEvent.click(screen.getByText('Done'));
  apiMock.setAuthStatusLoggedOut();
  await screen.findByText('Insert Card');

  // ---------------

  // Close polls with poll worker card
  apiMock.setAuthStatusPollWorkerLoggedIn(electionDefinition);
  await userEvent.click(await screen.findByText('Close Polls'));
  const closeModal = await screen.findByRole('alertdialog');
  apiMock.expectSetPollsState('polls_closed_final');
  apiMock.expectGetElectionState({ pollsState: 'polls_closed_final' });
  await userEvent.click(within(closeModal).getButton('Close Polls'));

  // Remove card
  apiMock.setAuthStatusLoggedOut();
  await screen.findByText('Voting is complete.');

  // Insert System Administrator card
  apiMock.setAuthStatusSystemAdministratorLoggedIn();
  await screen.findByText('System Administrator Menu');
  apiMock.setAuthStatusLoggedOut();

  // ---------------

  // Unconfigure with election manager card
  apiMock.setAuthStatusElectionManagerLoggedIn(electionDefinition);
  await screen.findByText('Election Manager Menu');

  // Unconfigure the machine
  apiMock.expectEjectUsbDrive();
  apiMock.expectUnconfigureMachine();
  apiMock.expectGetMachineConfig();
  apiMock.expectGetSystemSettings();
  apiMock.expectGetElectionRecord(null);
  apiMock.expectGetElectionState();
  await userEvent.click(screen.getByText('Unconfigure Machine'));
  await userEvent.click(screen.getButton('Delete All Election Data'));

  // Default Unconfigured
  apiMock.setAuthStatusLoggedOut();
  await screen.findByText(
    'Insert an election manager card to configure VxMark'
  );

  // Insert System Administrator card works when unconfigured
  apiMock.setAuthStatusSystemAdministratorLoggedIn();
  await screen.findByText('System Administrator Menu');
  apiMock.setAuthStatusLoggedOut();

  // ---------------

  // Configure with election manager card and USB
  apiMock.setAuthStatusElectionManagerLoggedIn(electionDefinition);
  await configureFromUsbThenRemove(apiMock, screen, electionDefinition);

  await screen.findByText('Election Manager Menu');
  apiMock.setAuthStatusLoggedOut();
  await screen.findByText(
    'Insert an election manager card to select a polling place.'
  );

  // Unconfigure with System Administrator card
  apiMock.setAuthStatusSystemAdministratorLoggedIn();
  apiMock.expectUnconfigureMachine();
  apiMock.expectGetMachineConfig();
  apiMock.expectGetSystemSettings();
  apiMock.expectGetElectionRecord(null);
  apiMock.expectGetElectionState();
  await userEvent.click(await screen.findByText('Unconfigure Machine'));
  const modal = await screen.findByRole('alertdialog');
  await userEvent.click(
    within(modal).getByRole('button', {
      name: 'Delete All Election Data',
    })
  );
  await vi.waitFor(() => {
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
  apiMock.setAuthStatusLoggedOut();
  await screen.findByText(
    'Insert an election manager card to configure VxMark'
  );

  // Verify that machine was unconfigured even after election manager reauth
  apiMock.setAuthStatusElectionManagerLoggedIn(electionDefinition);
  await screen.findByText(
    'Insert a USB drive containing a configuration package'
  );
});
