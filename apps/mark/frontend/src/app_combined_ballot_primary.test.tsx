import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { electionCombinedBallotPrimaryFixtures } from '@votingworks/fixtures';
import { userEvent } from '@testing-library/user-event';
import {
  anyPollingPlace,
  type BallotStyleId,
  type CandidateContest,
  pollingPlaceMembers,
} from '@votingworks/types';
import { find } from '@votingworks/basics';
import { hasTextAcrossElements } from '@votingworks/test-utils';
import { render, screen } from '../test/react_testing_library.tsx';

import { App } from './app.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../test/helpers/mock_api_client.tsx';

vi.setConfig({ testTimeout: 30_000 });

const electionDefinition =
  electionCombinedBallotPrimaryFixtures.readElectionDefinition();
const { election } = electionDefinition;
const pollingPlace = anyPollingPlace(election);
const [precinctOrSplit] = pollingPlaceMembers(election, pollingPlace);

const BALLOT_STYLE_ID = 'ballot-style-1' as BallotStyleId;
const PRECINCT_ID = precinctOrSplit!.precinct.id;
const PRECINCT_NAME = precinctOrSplit!.precinct.name;

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  apiMock = createApiMock();
  apiMock.expectGetMachineConfig();
  apiMock.expectGetSystemSettings();
  apiMock.expectGetElectionRecord(electionDefinition);
  apiMock.expectGetElectionState({
    pollingPlaceId: pollingPlace.id,
    pollsState: 'polls_open',
  });
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

test('poll worker activates session, voter picks party and walks through ballot', async () => {
  render(<App apiClient={apiMock.mockApiClient} />);
  await screen.findByText('Insert Card');

  // Poll worker logs in to activate a cardless voter session.
  apiMock.setAuthStatusPollWorkerLoggedIn(electionDefinition);
  await screen.findByText('Start a New Voting Session');

  apiMock.mockApiClient.startCardlessVoterSession
    .expectCallWith({
      ballotStyleId: BALLOT_STYLE_ID,
      precinctId: PRECINCT_ID,
    })
    .resolves();
  await userEvent.click(screen.getButton(PRECINCT_NAME));
  apiMock.setAuthStatusPollWorkerLoggedIn(electionDefinition, {
    cardlessVoterUserParams: {
      ballotStyleId: BALLOT_STYLE_ID,
      precinctId: PRECINCT_ID,
    },
  });

  // After activation the poll worker sees the BallotStyleLabel. For open
  // primaries it shows just the precinct — no party since the ballot style
  // has none.
  await screen.findByText('Remove Card to Begin Voting Session');
  await screen.findByText(
    hasTextAcrossElements(`Ballot Style: ${PRECINCT_NAME}`)
  );
  expect(screen.queryByText(/Precinct:/)).toBeNull();

  // Poll worker removes card; voter takes over.
  apiMock.setAuthStatusCardlessVoterLoggedIn({
    ballotStyleId: BALLOT_STYLE_ID,
    precinctId: PRECINCT_ID,
  });
  await screen.findByText('Start Voting');

  // Start screen -> party selection
  screen.getByText(
    hasTextAcrossElements('Number of contests on your ballot: 13')
  );
  await userEvent.click(screen.getByText('Start Voting'));
  await screen.findByRole('heading', { name: 'Choose Your Party' });

  // Next disabled until a party is selected
  expect(screen.getButton(/next/i)).toBeDisabled();

  // Select Democratic
  await userEvent.click(screen.getButton('Democratic Party'));
  expect(screen.getButton(/next/i)).toBeEnabled();

  // Advance to the first contest — only Democratic + nonpartisan contests appear.
  await userEvent.click(screen.getButton(/next/i));
  await screen.findByRole('heading', { name: 'Governor' });

  // Walk through all contests to review. The voter should see exactly the
  // Democratic partisan contests + all nonpartisan contests for
  // ballot-style-1 — and none of the Republican or Libertarian partisan
  // contests.
  const expectedContestTitles = [
    'Governor',
    'Secretary of State',
    'Attorney General',
    'Representative in Congress',
    'State Representative',
    'County Commissioner',
    'Delegate to County Convention',
    'Circuit Court Judge',
    'Probate Court Judge',
    'Board of Education Member',
    'County Road Millage Renewal',
    'Public Safety Millage',
    'Library Millage Renewal',
  ];
  for (const title of expectedContestTitles) {
    await screen.findByRole('heading', { name: title });
    await userEvent.click(screen.getButton(/next/i));
  }
  await screen.findByRole('heading', { name: /review your votes/i });

  // From the review screen, "Change Party" lands on party selection in
  // review mode with a Review button to return
  await userEvent.click(screen.getButton(/change party/i));
  await screen.findByRole('heading', { name: 'Choose Your Party' });
  await userEvent.click(screen.getButton(/review/i));
  await screen.findByRole('heading', { name: /review your votes/i });
});

test('switching party clears votes from the previous party', async () => {
  render(<App apiClient={apiMock.mockApiClient} />);
  await screen.findByText('Insert Card');

  apiMock.setAuthStatusCardlessVoterLoggedIn({
    ballotStyleId: BALLOT_STYLE_ID,
    precinctId: PRECINCT_ID,
  });
  await screen.findByText('Start Voting');

  // Pick Democratic and vote for a Democratic Governor candidate
  await userEvent.click(screen.getByText('Start Voting'));
  await screen.findByRole('heading', { name: 'Choose Your Party' });
  await userEvent.click(screen.getButton('Democratic Party'));
  await userEvent.click(screen.getButton(/next/i));
  await screen.findByRole('heading', { name: 'Governor' });

  const demGovernorContest = find(
    election.contests,
    (c): c is CandidateContest => c.id === 'governor-democratic'
  );
  const demGovernorCandidate = demGovernorContest.candidates[0]!;
  await userEvent.click(screen.getByText(demGovernorCandidate.name));

  // Back to party selection, switch to Republican (clears votes), then back
  // to Democratic. The Democratic vote from earlier should be gone.
  await userEvent.click(screen.getButton(/back/i));
  await screen.findByRole('heading', { name: 'Choose Your Party' });
  await userEvent.click(screen.getButton('Republican Party'));
  // Confirm the change-party modal that appears because there are votes.
  await userEvent.click(
    await screen.findByRole('button', { name: /^change party/i })
  );
  await userEvent.click(screen.getButton(/next/i));
  await screen.findByRole('heading', { name: 'Governor' });

  // The Republican Governor candidates are shown, not the Democratic ones.
  const repGovernorContest = find(
    election.contests,
    (c): c is CandidateContest => c.id === 'governor-republican'
  );
  screen.getByText(repGovernorContest.candidates[0]!.name);
  expect(screen.queryByText(demGovernorCandidate.name)).toBeNull();

  await userEvent.click(screen.getButton(/back/i));
  await screen.findByRole('heading', { name: 'Choose Your Party' });
  await userEvent.click(screen.getButton('Democratic Party'));
  await userEvent.click(screen.getButton(/next/i));
  await screen.findByRole('heading', { name: 'Governor' });

  // Jump to the review screen to inspect the Democratic Governor contest
  await userEvent.click(screen.getButton(/view all/i));
  await screen.findByRole('heading', { name: /review your votes/i });

  // The Democratic Governor candidate the voter previously selected should
  // no longer appear on the review — vote was cleared by the party switch.
  expect(screen.queryByText(demGovernorCandidate.name)).toBeNull();
});
