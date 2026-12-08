import { describe, expect, test } from 'vitest';
import {
  type BallotStyle,
  type Contest,
  type ElectionRegisteredVoterCountsByParty,
  type ElectionType,
  LanguageCode,
  type PollingPlace,
  type Precinct,
} from '@votingworks/types';
import type { ElectionInfo } from '@votingworks/hub-backend';
import { userEvent } from '@testing-library/user-event';
import { DateWithoutTime, sleep } from '@votingworks/basics';
import { createMemoryHistory } from 'history';
import { routes } from './routes.ts';
import { withRoute } from '../test/routing_helpers.tsx';
import {
  createMockApiClient,
  type MockApiClient,
  provideApi,
} from '../test/api_helpers.tsx';
import { render, screen, within } from '../test/react_testing_library.ts';
import { BallotsStatus } from './ballots_status.tsx';

const electionId = 'election-1';

test('ballots incomplete', async () => {
  const api = createMockApiClient();
  mockBallotStyles(api, []);
  mockFinalizedAt(api, null);
  mockApprovedAt(api, null);
  mockStateFeatures(api, {});
  mockElectionInfo(api, 'general');
  mockContests(api, []);
  mockPrecincts(api, []);
  mockRegisteredVoterCounts(api, {});
  mockPollingPlaces(api, []);

  renderUi(api);

  const soleHeading = await screen.findByRole('heading');
  api.assertComplete();

  expect(soleHeading).toHaveTextContent('Ballots Incomplete');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

describe('straight party contest is missing', () => {
  const ballotStyles = [{} as unknown as BallotStyle]; // Content irrelevant.
  const straightPartyContest = {
    type: 'straight-party',
  } as unknown as Contest;
  const otherContest = { type: 'candidate' } as unknown as Contest;

  test('blocks a general election missing its straight party contest', async () => {
    const api = createMockApiClient();
    mockBallotStyles(api, ballotStyles);
    mockFinalizedAt(api, null);
    mockApprovedAt(api, null);
    mockStateFeatures(api, { STRAIGHT_PARTY_VOTING: true });
    mockElectionInfo(api, 'general');
    mockContests(api, [otherContest]);
    mockPrecincts(api, []);
    mockRegisteredVoterCounts(api, {});
    mockPollingPlaces(api, []);

    renderUi(api);

    const soleHeading = await screen.findByRole('heading');
    api.assertComplete();

    expect(soleHeading).toHaveTextContent(
      'Cannot generate straight party contest'
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  test('does not block when the straight party contest is present', async () => {
    const api = createMockApiClient();
    mockBallotStyles(api, ballotStyles);
    mockFinalizedAt(api, null);
    mockApprovedAt(api, null);
    mockStateFeatures(api, { STRAIGHT_PARTY_VOTING: true });
    mockElectionInfo(api, 'general');
    mockContests(api, [straightPartyContest, otherContest]);
    mockPrecincts(api, []);
    mockRegisteredVoterCounts(api, {});
    mockPollingPlaces(api, []);

    renderUi(api);

    await screen.findByRole('heading', { name: 'Ballots Not Finalized' });
    api.assertComplete();
  });

  test('does not block a non-general election', async () => {
    const api = createMockApiClient();
    mockBallotStyles(api, ballotStyles);
    mockFinalizedAt(api, null);
    mockApprovedAt(api, null);
    mockStateFeatures(api, { STRAIGHT_PARTY_VOTING: true });
    mockElectionInfo(api, 'primary');
    mockContests(api, [otherContest]);
    mockPrecincts(api, []);
    mockRegisteredVoterCounts(api, {});
    mockPollingPlaces(api, []);

    renderUi(api);

    await screen.findByRole('heading', { name: 'Ballots Not Finalized' });
    api.assertComplete();
  });
});

test('ballots ready to finalize', async () => {
  const api = createMockApiClient();
  mockBallotStyles(api, [{} as unknown as BallotStyle]); // Content irrelevant.
  mockFinalizedAt(api, null);
  mockApprovedAt(api, null);
  mockStateFeatures(api, {});
  mockElectionInfo(api, 'general');
  mockContests(api, []);
  mockPrecincts(api, []);
  mockRegisteredVoterCounts(api, {});
  mockPollingPlaces(api, []);

  renderUi(api);

  const soleHeading = await screen.findByRole('heading');
  api.assertComplete();

  expect(soleHeading).toHaveTextContent('Ballots Not Finalized');
  await userEvent.click(screen.getButton(/finalize/i));
  const confirmModal = screen.getByRole('alertdialog');

  api.finalizeBallots.expectCallWith({ electionId }).resolves();
  mockFinalizedAt(api, new Date());
  mockApprovedAt(api, null);

  await userEvent.click(within(confirmModal).getButton(/finalize/i));

  await sleep(0);
  api.assertComplete();
});

test('start finalize and cancel', async () => {
  const api = createMockApiClient();
  mockBallotStyles(api, [{} as unknown as BallotStyle]); // Content irrelevant.
  mockFinalizedAt(api, null);
  mockApprovedAt(api, null);
  mockStateFeatures(api, {});
  mockElectionInfo(api, 'general');
  mockContests(api, []);
  mockPrecincts(api, []);
  mockRegisteredVoterCounts(api, {});
  mockPollingPlaces(api, []);

  renderUi(api);

  await screen.findByRole('heading', { name: 'Ballots Not Finalized' });
  api.assertComplete();

  await userEvent.click(screen.getButton(/finalize/i));
  const confirmModal = screen.getByRole('alertdialog');

  await userEvent.click(within(confirmModal).getButton(/cancel/i));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

  api.assertComplete();
});

test('start finalize and confirm', async () => {
  const api = createMockApiClient();
  mockBallotStyles(api, [{} as unknown as BallotStyle]); // Content irrelevant.
  mockFinalizedAt(api, null);
  mockApprovedAt(api, null);
  mockStateFeatures(api, {});
  mockElectionInfo(api, 'general');
  mockContests(api, []);
  mockPrecincts(api, []);
  mockRegisteredVoterCounts(api, {});
  mockPollingPlaces(api, []);

  renderUi(api);

  await screen.findByRole('heading', { name: 'Ballots Not Finalized' });
  api.assertComplete();

  await userEvent.click(screen.getButton(/finalize/i));
  const confirmModal = screen.getByRole('alertdialog');

  api.finalizeBallots.expectCallWith({ electionId }).resolves();
  mockFinalizedAt(api, new Date());
  mockApprovedAt(api, null);

  await userEvent.click(within(confirmModal).getButton(/finalize/i));

  await sleep(0);
  api.assertComplete();
});

test.each([false, true])(
  'finalize confirmation modal text - is post-finalize change fee warning enabled: %s',
  async (isPostFinalizeChangeFeeWarningEnabled) => {
    const api = createMockApiClient();
    mockBallotStyles(api, [{} as unknown as BallotStyle]); // Content irrelevant.
    mockFinalizedAt(api, null);
    mockApprovedAt(api, null);
    mockStateFeatures(api, {
      POST_FINALIZE_CHANGE_FEE_WARNING: isPostFinalizeChangeFeeWarningEnabled,
    });
    mockElectionInfo(api, 'general');
    mockContests(api, []);
    mockPrecincts(api, []);
    mockRegisteredVoterCounts(api, {});
    mockPollingPlaces(api, []);

    renderUi(api);

    await screen.findByRole('heading', { name: 'Ballots Not Finalized' });
    await userEvent.click(screen.getButton(/finalize/i));

    const modal = await screen.findByRole('alertdialog');
    within(modal).getByText(
      'Once ballots are finalized, the election may not be edited further.'
    );
    const warningText = 'Requesting a change after finalizing may incur a fee.';
    if (isPostFinalizeChangeFeeWarningEnabled) {
      within(modal).getByText(warningText);
    } else {
      expect(within(modal).queryByText(warningText)).not.toBeInTheDocument();
    }
  }
);

test('ballots finalized', async () => {
  const api = createMockApiClient();
  mockBallotStyles(api, [{} as unknown as BallotStyle]); // Content irrelevant.
  mockFinalizedAt(api, new Date());
  mockApprovedAt(api, null);
  mockStateFeatures(api, {});
  mockElectionInfo(api, 'general');
  mockContests(api, []);
  mockPrecincts(api, []);
  mockRegisteredVoterCounts(api, {});
  mockPollingPlaces(api, []);

  renderUi(api);

  const soleHeading = await screen.findByRole('heading');
  api.assertComplete();

  expect(soleHeading).toHaveTextContent('Ballots Finalized');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('ballots approved', async () => {
  const api = createMockApiClient();
  mockBallotStyles(api, [{} as unknown as BallotStyle]); // Content irrelevant.
  mockFinalizedAt(api, new Date());
  mockApprovedAt(api, new Date());
  mockStateFeatures(api, {});
  mockElectionInfo(api, 'general');
  mockContests(api, []);
  mockPrecincts(api, []);
  mockRegisteredVoterCounts(api, {});
  mockPollingPlaces(api, []);

  const { history } = renderUi(api);

  const soleHeading = await screen.findByRole('heading');
  api.assertComplete();

  expect(soleHeading).toHaveTextContent('Ready for Download');
  const downloadsLink = screen.getButton(/downloads/i);

  await userEvent.click(downloadsLink);

  const downloadsUrlPath = routes.election(electionId).downloads.path;
  expect(history.location.pathname).toEqual(downloadsUrlPath);
});

describe('registered voter counts', () => {
  test('validation failed - partial registered voter counts (non-split precinct)', async () => {
    const api = createMockApiClient();
    mockBallotStyles(api, [{} as unknown as BallotStyle]); // Content irrelevant.
    mockFinalizedAt(api, null);
    mockApprovedAt(api, null);
    mockStateFeatures(api, {});
    mockElectionInfo(api, 'general');
    mockContests(api, []);
    mockPrecincts(api, [
      { id: 'p1', name: 'Precinct 1', districtIds: [] },
      { id: 'p2', name: 'Precinct 2', districtIds: [] },
    ]);
    // Only p1 has a count, p2 does not - partial RVC
    mockRegisteredVoterCounts(api, { p1: { total: 100 } });
    mockPollingPlaces(api, []);

    renderUi(api);

    const soleHeading = await screen.findByRole('heading');
    api.assertComplete();

    expect(soleHeading).toHaveTextContent(
      'Registered voter counts must be provided for all precincts and splits, or none'
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  test('validation failed - partial registered voter counts (split precinct)', async () => {
    const api = createMockApiClient();
    mockBallotStyles(api, [{} as unknown as BallotStyle]); // Content irrelevant.
    mockFinalizedAt(api, null);
    mockApprovedAt(api, null);
    mockStateFeatures(api, {});
    mockElectionInfo(api, 'general');
    mockContests(api, []);
    mockPrecincts(api, [
      {
        id: 'p1',
        name: 'Precinct 1',
        splits: [
          { id: 's1', name: 'Split 1', districtIds: [] },
          { id: 's2', name: 'Split 2', districtIds: [] },
        ],
      },
    ]);
    // Only split s1 has a count, s2 does not - partial RVC
    mockRegisteredVoterCounts(api, { p1: { splits: { s1: { total: 100 } } } });
    mockPollingPlaces(api, []);

    renderUi(api);

    const soleHeading = await screen.findByRole('heading');
    api.assertComplete();

    expect(soleHeading).toHaveTextContent(
      'Registered voter counts must be provided for all precincts and splits, or none'
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('absentee polling place coverage', () => {
  const precincts: Precinct[] = [
    { id: 'p1', name: 'Precinct 1', districtIds: [] },
    { id: 'p2', name: 'Precinct 2', districtIds: [] },
  ];

  function mockCommon(api: MockApiClient, features: Record<string, boolean>) {
    mockBallotStyles(api, [{} as unknown as BallotStyle]); // Content irrelevant.
    mockFinalizedAt(api, null);
    mockApprovedAt(api, null);
    mockStateFeatures(api, features);
    mockElectionInfo(api, 'general');
    mockContests(api, []);
    mockPrecincts(api, precincts);
    mockRegisteredVoterCounts(api, {});
  }

  test('validation failed - a precinct is not covered by an absentee place', async () => {
    const api = createMockApiClient();
    mockCommon(api, { EDIT_POLLING_PLACES: true });
    // Absentee place covers only p1, leaving p2 uncovered.
    mockPollingPlaces(api, [
      {
        id: 'absentee-1',
        name: 'Absentee Voting',
        type: 'absentee',
        precincts: { p1: { type: 'whole' } },
      },
    ]);

    renderUi(api);

    const soleHeading = await screen.findByRole('heading');
    api.assertComplete();

    expect(soleHeading).toHaveTextContent(
      'Absentee polling places must cover every precinct'
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  test('validation passes when absentee places cover all precincts', async () => {
    const api = createMockApiClient();
    mockCommon(api, { EDIT_POLLING_PLACES: true });
    mockPollingPlaces(api, [
      {
        id: 'absentee-1',
        name: 'Absentee Voting',
        type: 'absentee',
        precincts: { p1: { type: 'whole' }, p2: { type: 'whole' } },
      },
    ]);

    renderUi(api);

    await screen.findByRole('heading', { name: 'Ballots Not Finalized' });
    api.assertComplete();
  });

  test('no validation when the state allows empty absentee polling places', async () => {
    const api = createMockApiClient();
    mockCommon(api, {
      EDIT_POLLING_PLACES: true,
      OMIT_ABSENTEE_POLLING_PLACES: true,
    });
    // No absentee places at all, but coverage is not required for this state.
    mockPollingPlaces(api, []);

    renderUi(api);

    await screen.findByRole('heading', { name: 'Ballots Not Finalized' });
    api.assertComplete();
  });
});

function mockApprovedAt(api: MockApiClient, date: Date | null) {
  api.getBallotsApprovedAt.expectCallWith({ electionId }).resolves(date);
}

function mockFinalizedAt(api: MockApiClient, date: Date | null) {
  api.getBallotsFinalizedAt.expectCallWith({ electionId }).resolves(date);
}

function mockBallotStyles(api: MockApiClient, styles: BallotStyle[]) {
  api.listBallotStyles.expectCallWith({ electionId }).resolves(styles);
}

function mockStateFeatures(
  api: MockApiClient,
  features: Record<string, boolean>
) {
  api.getStateFeatures.expectCallWith({ electionId }).resolves(features);
}

function mockElectionInfo(api: MockApiClient, type: ElectionType) {
  const electionInfo: ElectionInfo = {
    electionId,
    jurisdictionId: 'jurisdiction-1',
    type,
    primaryType: type === 'primary' ? 'closed' : null,
    date: new DateWithoutTime('2024-11-05'),
    title: 'Test Election',
    state: 'MI',
    jurisdictionName: 'Test County',
    seal: '',
    languageCodes: [LanguageCode.ENGLISH],
  };
  api.getElectionInfo.expectCallWith({ electionId }).resolves(electionInfo);
}

function mockContests(api: MockApiClient, contests: Contest[]) {
  api.listContests.expectCallWith({ electionId }).resolves(contests);
}

function mockPrecincts(api: MockApiClient, precincts: Precinct[]) {
  api.listPrecincts.expectCallWith({ electionId }).resolves(precincts);
}

function mockRegisteredVoterCounts(
  api: MockApiClient,
  counts: ElectionRegisteredVoterCountsByParty
) {
  api.getRegisteredVoterCounts.expectCallWith({ electionId }).resolves(counts);
}

function mockPollingPlaces(api: MockApiClient, pollingPlaces: PollingPlace[]) {
  api.listPollingPlaces.expectCallWith({ electionId }).resolves(pollingPlaces);
}

function renderUi(api: MockApiClient) {
  const paramPath = routes.election(':electionId').ballots.root.path;
  const { path } = routes.election(electionId).ballots.root;
  const history = createMemoryHistory({ initialEntries: [path] });

  const result = render(
    provideApi(api, withRoute(<BallotsStatus />, { history, paramPath, path }))
  );

  return { history, result };
}
