import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { assertDefined } from '@votingworks/basics';
import {
  electionPrimaryPrecinctSplitsFixtures,
  readElectionGeneralDefinition,
} from '@votingworks/fixtures';
import { hasTextAcrossElements } from '@votingworks/test-utils';
import { createMemoryHistory } from 'history';
import { Router } from 'react-router-dom';

import { userEvent } from '@testing-library/user-event';
import { getGroupedBallotStyles } from '@votingworks/utils';
import {
  DEFAULT_SYSTEM_SETTINGS,
  type BallotStyle,
  type Election,
} from '@votingworks/types';
import type { ManualResultsMetadata } from '@votingworks/admin-backend';
import { screen, within } from '../../../test/react_testing_library.tsx';
import {
  ALL_MANUAL_TALLY_BALLOT_TYPES,
  ManualTalliesTab,
} from './manual_tallies_tab.tsx';
import { renderInAppContext } from '../../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../../test/helpers/mock_api_client.ts';
import { mockManualResultsMetadata } from '../../../test/api_mock_data.ts';

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
  });

  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
});

const electionDefinition =
  electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();
const { election } = electionDefinition;

test('initial table without manual tallies & adding a manual tally - primary election', async () => {
  const history = createMemoryHistory();
  apiMock.expectGetManualResultsMetadata([]);
  apiMock.expectGetSystemSettings();
  renderInAppContext(
    <Router history={history}>
      <ManualTalliesTab />
    </Router>,
    {
      route: '/tally/manual',
      electionDefinition,
      apiMock,
    }
  );

  await screen.findByText('No manual tallies entered.');
  expect(screen.queryByRole('table')).not.toBeInTheDocument();

  expect(
    screen.queryByRole('button', { name: 'Remove All' })
  ).not.toBeInTheDocument();

  // adding a manual tally
  expect(screen.getButton('Enter Tallies')).toBeDisabled();
  expect(screen.getByLabelText('Voting Method')).toBeDisabled();

  await userEvent.click(screen.getByLabelText('Ballot Style'));
  const ballotStyleOptions = screen.getByText(
    'Precinct 1 - Mammal'
  ).parentElement!;
  expect(
    [...ballotStyleOptions.children].map((option) => option.textContent)
  ).toEqual([
    'Precinct 1 - Mammal',
    'Precinct 1 - Fish',
    'Precinct 2 - Mammal',
    'Precinct 2 - Fish',
    'Precinct 3 - Mammal',
    'Precinct 3 - Fish',
    'Precinct 4 - Split 1 - Mammal',
    'Precinct 4 - Split 1 - Fish',
    'Precinct 4 - Split 2 - Mammal',
    'Precinct 4 - Split 2 - Fish',
  ]);
  await userEvent.click(screen.getByText('Precinct 1 - Mammal'));

  expect(screen.getButton('Enter Tallies')).toBeDisabled();

  await userEvent.click(screen.getByLabelText('Voting Method'));
  const votingMethodOptions = screen.getByText('Absentee').parentElement!;
  await userEvent.click(within(votingMethodOptions).getByText('Precinct'));

  // Modal for uploading an ERR file. Functionality tested at component level.
  await userEvent.click(screen.getButton('Import Results'));
  screen.getByText('Insert a USB drive in order to import a results file.');
  await userEvent.click(screen.getByText('Cancel'));

  // Entering data manually
  await userEvent.click(screen.getButton('Enter Tallies'));
  expect(history.location.pathname).toEqual(
    '/tally/manual/1-Ma/precinct/precinct-c1-w1-1'
  );
});

test('adding a manual tally - general election', async () => {
  // eslint-disable-next-line @typescript-eslint/no-shadow
  const electionDefinition = readElectionGeneralDefinition();
  const history = createMemoryHistory();
  apiMock.expectGetManualResultsMetadata([]);
  apiMock.expectGetSystemSettings();
  renderInAppContext(
    <Router history={history}>
      <ManualTalliesTab />
    </Router>,
    {
      route: '/tally/manual',
      electionDefinition,
      apiMock,
    }
  );

  await screen.findByText('No manual tallies entered.');
  expect(screen.queryByRole('table')).not.toBeInTheDocument();

  expect(
    screen.queryByRole('button', { name: 'Remove All' })
  ).not.toBeInTheDocument();

  // adding a manual tally
  expect(screen.getButton('Enter Tallies')).toBeDisabled();
  expect(screen.getByLabelText('Voting Method')).toBeDisabled();

  await userEvent.click(screen.getByLabelText('Ballot Style'));
  const ballotStyleOptions =
    screen.getByText('Center Springfield').parentElement!;
  expect(
    [...ballotStyleOptions.children].map((option) => option.textContent)
  ).toEqual([
    'Center Springfield',
    'North Springfield - Split 1',
    'North Springfield - Split 2',
  ]);
  await userEvent.click(screen.getByText('North Springfield - Split 1'));

  expect(screen.getButton('Enter Tallies')).toBeDisabled();

  await userEvent.click(screen.getByLabelText('Voting Method'));
  await userEvent.click(screen.getByText('Absentee'));

  // Modal for uploading an ERR file. Functionality tested at component level.
  await userEvent.click(screen.getButton('Import Results'));
  screen.getByText('Insert a USB drive in order to import a results file.');
  await userEvent.click(screen.getByText('Cancel'));

  // Entering data manually
  await userEvent.click(screen.getButton('Enter Tallies'));
  expect(history.location.pathname).toEqual('/tally/manual/5/absentee/21');
});

test('link to edit an existing tally', async () => {
  const history = createMemoryHistory();
  apiMock.expectGetManualResultsMetadata(mockManualResultsMetadata);
  apiMock.expectGetSystemSettings();
  renderInAppContext(
    <Router history={history}>
      <ManualTalliesTab />
    </Router>,
    {
      route: '/tally/manual',
      electionDefinition,
      apiMock,
    }
  );

  await screen.findByText('Total Ballots: 10');
  expect(screen.getButton('Remove All')).not.toBeDisabled();

  await userEvent.click(screen.getButton('Edit'));
  expect(history.location.pathname).toEqual(
    '/tally/manual/1-Ma/precinct/precinct-c1-w1-1'
  );
});

test('table shows tally info and entry progress', async () => {
  apiMock.expectGetManualResultsMetadata([
    {
      ...mockManualResultsMetadata[0]!,
      enteredContestCount: 2,
      firstUnresolvedContestId: 'zoo-council-mammal',
    },
    {
      ...mockManualResultsMetadata[0]!,
      votingMethod: 'absentee',
      enteredContestCount: 3,
      invalidContestCount: 1,
      firstUnresolvedContestId: 'best-animal-mammal',
    },
    {
      ...mockManualResultsMetadata[0]!,
      votingMethod: 'early_voting',
      invalidContestCount: 2,
      firstUnresolvedContestId: 'new-zoo-either',
    },
  ]);
  apiMock.expectGetSystemSettings();
  const history = createMemoryHistory();
  renderInAppContext(<ManualTalliesTab />, {
    electionDefinition,
    apiMock,
    history,
  });

  const table = await screen.findByRole('table');
  expect(
    within(table)
      .getAllByRole('columnheader')
      .map((th) => th.textContent)
  ).toEqual(['Ballot Style', 'Voting Method', 'Ballots', '', '', '']);
  expect(
    within(table)
      .getAllByRole('cell')
      .map((td) => td.textContent)
  ).toEqual([
    'Precinct 1 - Mammal',
    'Absentee',
    '10',
    "1 contest doesn't add up",
    'Continue',
    'Remove',
    'Precinct 1 - Mammal',
    'Early Voting',
    '10',
    "2 contests don't add up",
    'Continue',
    'Remove',
    'Precinct 1 - Mammal',
    'Precinct',
    '10',
    '2 of 5 contests entered',
    'Continue',
    'Remove',
    'Total Ballots: 30',
    'Remove All',
  ]);

  await userEvent.click(screen.getAllButtons('Continue')[2]!);
  expect(history.location.pathname).toEqual(
    '/tally/manual/1-Ma/precinct/precinct-c1-w1-1/zoo-council-mammal'
  );
});

test('delete an existing tally', async () => {
  apiMock.expectGetManualResultsMetadata(mockManualResultsMetadata);
  apiMock.expectGetSystemSettings();
  renderInAppContext(<ManualTalliesTab />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Total Ballots: 10');
  expect(screen.getButton('Remove All')).toBeEnabled();

  await userEvent.click(screen.getButton('Remove'));
  const modal = await screen.findByRole('alertdialog');
  within(modal).getByText(
    hasTextAcrossElements(/Ballot Style: Precinct 1 - Mammal/)
  );
  within(modal).getByText(hasTextAcrossElements(/Voting Method: Precinct/));

  // expect delete request and refetch
  apiMock.expectDeleteManualResults({
    precinctId: 'precinct-c1-w1-1',
    ballotStyleGroupId: '1-Ma',
    votingMethod: 'precinct',
  });
  apiMock.expectGetManualResultsMetadata([]);
  await userEvent.click(screen.getButton('Remove Manual Tallies'));
  await vi.waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  );
});

test('full table & clearing all data', async () => {
  apiMock.expectGetManualResultsMetadata(
    getGroupedBallotStyles(election.ballotStyles).flatMap((bs) =>
      bs.precincts.flatMap((precinctId) =>
        ALL_MANUAL_TALLY_BALLOT_TYPES.map((votingMethod) => ({
          ballotStyleGroupId: bs.id,
          precinctId,
          votingMethod,
          ballotCount: 10,
          createdAt: new Date().toISOString(),
          contestCount: 5,
          enteredContestCount: 5,
          invalidContestCount: 0,
        }))
      )
    )
  );
  apiMock.expectGetSystemSettings();
  renderInAppContext(<ManualTalliesTab />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Total Ballots: 200');
  expect(screen.getButton('Remove All')).toBeEnabled();

  // adding row should be gone
  expect(screen.queryByLabelText('Ballot Style')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Voting Method')).not.toBeInTheDocument();
  expect(screen.queryByText('Enter Tallies')).not.toBeInTheDocument();

  // existing entries
  expect(screen.getAllButtons('Edit')).toHaveLength(20);
  expect(screen.getAllButtons('Remove')).toHaveLength(20);

  // clearing all results
  await userEvent.click(screen.getButton('Remove All'));
  const modal = await screen.findByRole('alertdialog');

  apiMock.expectDeleteAllManualResults();
  apiMock.expectGetManualResultsMetadata([]);
  await userEvent.click(within(modal).getButton('Remove All Manual Tallies'));

  await screen.findByText('Enter Tallies');
  screen.getByLabelText('Ballot Style');
  screen.getByLabelText('Voting Method');
});

test('disable buttons when results are official', async () => {
  apiMock.expectGetManualResultsMetadata(mockManualResultsMetadata);
  apiMock.expectGetSystemSettings();
  renderInAppContext(<ManualTalliesTab />, {
    electionDefinition,
    isOfficialResults: true,
    apiMock,
  });

  await screen.findByText('Total Ballots: 10');
  expect(screen.getButton('Remove All')).toBeDisabled();
  expect(screen.getButton('Remove')).toBeDisabled();
  expect(screen.getButton('Edit')).toBeDisabled();
  expect(screen.getByLabelText('Ballot Style')).toBeDisabled();
  expect(screen.getByLabelText('Voting Method')).toBeDisabled();
});

test('voting method dropdown includes early voting when enabled in system settings', async () => {
  const electionGeneralDefinition = readElectionGeneralDefinition();
  apiMock.expectGetManualResultsMetadata([]);
  apiMock.expectGetSystemSettings({
    ...DEFAULT_SYSTEM_SETTINGS,
    enableEarlyVoting: true,
  });
  renderInAppContext(<ManualTalliesTab />, {
    route: '/tally/manual',
    electionDefinition: electionGeneralDefinition,
    apiMock,
  });

  await screen.findByText('No manual tallies entered.');

  await userEvent.click(screen.getByLabelText('Ballot Style'));
  await userEvent.click(screen.getByText('Center Springfield'));

  await userEvent.click(screen.getByLabelText('Voting Method'));
  const votingMethodOptions = assertDefined(
    screen.getByText('Early Voting').parentElement
  );
  expect([...votingMethodOptions.children].map((o) => o.textContent)).toEqual([
    'Early Voting',
    'Precinct',
    'Absentee',
  ]);
});

describe('closed primary nonpartisan ballot styles', () => {
  const baseElection = electionDefinition.election;

  const nonPartisanBallotStyle: BallotStyle = {
    ...baseElection.ballotStyles[0]!,
    id: '1_NP_en',
    languages: ['en'],
    groupId: '1_NP',
    partyId: undefined,
  };

  const closedPrimary: Election = {
    ...baseElection,
    ballotStyles: [...baseElection.ballotStyles, nonPartisanBallotStyle],
    primaryType: 'closed',
  };

  function renderTab() {
    const history = createMemoryHistory();
    renderInAppContext(
      <Router history={history}>
        <ManualTalliesTab />
      </Router>,
      {
        route: '/tally/manual',
        electionDefinition: { election: closedPrimary, ballotHash: 'unused' },
        apiMock,
      }
    );
  }

  test('dropdown shows nonpartisan label', async () => {
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetSystemSettings();

    renderTab();

    await userEvent.click(await screen.findByLabelText('Ballot Style'));
    const options = screen.getAllByRole('option')[0]!.parentElement!;

    expect([...options.children].map((o) => o.textContent)).toEqual([
      'Precinct 1 - Mammal',
      'Precinct 1 - Fish',
      'Precinct 1 - Nonpartisan',
      'Precinct 2 - Mammal',
      'Precinct 2 - Fish',
      'Precinct 2 - Nonpartisan',
      'Precinct 3 - Mammal',
      'Precinct 3 - Fish',
      'Precinct 4 - Split 1 - Mammal',
      'Precinct 4 - Split 1 - Fish',
      'Precinct 4 - Split 2 - Mammal',
      'Precinct 4 - Split 2 - Fish',
    ]);
  });

  test('results table shows nonpartisan label', async () => {
    const results: ManualResultsMetadata = {
      ...mockManualResultsMetadata[0]!,
      ballotStyleGroupId: nonPartisanBallotStyle.groupId,
      precinctId: nonPartisanBallotStyle.precincts[0]!,
    };

    apiMock.expectGetManualResultsMetadata([results]);
    apiMock.expectGetSystemSettings();

    renderTab();

    const table = await screen.findByRole('table');
    within(table).getByRole('cell', { name: 'Precinct 1 - Nonpartisan' });
  });

  test('delete modal shows nonpartisan label', async () => {
    const results: ManualResultsMetadata = {
      ...mockManualResultsMetadata[0]!,
      ballotStyleGroupId: nonPartisanBallotStyle.groupId,
      precinctId: nonPartisanBallotStyle.precincts[0]!,
    };

    apiMock.expectGetManualResultsMetadata([results]);
    apiMock.expectGetSystemSettings();

    renderTab();

    await userEvent.click(await screen.findButton('Remove'));
    const modal = await screen.findByRole('alertdialog');
    within(modal).getByText(
      hasTextAcrossElements(/Ballot Style: Precinct 1 - Nonpartisan/)
    );
  });
});
