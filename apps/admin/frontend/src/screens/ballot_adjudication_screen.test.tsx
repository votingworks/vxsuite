import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  electionCombinedBallotPrimaryFixtures,
  electionStraightPartyFixtures,
  readElectionTwoPartyPrimaryDefinition,
} from '@votingworks/fixtures';
import {
  AdjudicationReason,
  BallotType,
  DEFAULT_SYSTEM_SETTINGS,
  type Election,
  type BallotPageLayout,
  type Rect,
  type SystemSettings,
} from '@votingworks/types';
import type {
  AdjudicatedCvrContest,
  AdjudicatedContestOptions,
  BallotAdjudicationData,
  BallotImages,
  ContestAdjudicationData,
  CvrContestTag,
  CvrTag,
  WriteInRecord,
} from '@votingworks/admin-backend';
import {
  HIGHLIGHT_PRIMARY_BACKGROUND,
  HIGHLIGHT_WARNING_BACKGROUND,
} from '@votingworks/ui';
import { userEvent } from '@testing-library/user-event';
import { createMemoryHistory } from 'history';
import { Route, Switch } from 'react-router-dom';
import { assertDefined, err } from '@votingworks/basics';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '../../test/react_testing_library.tsx';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';
import {
  BallotAdjudicationScreen,
  BallotAdjudicationScreenWrapper,
} from './ballot_adjudication_screen.tsx';
import { AdjudicationStartScreen } from './adjudication_start_screen.tsx';
import { routerPaths } from '../router_paths.ts';

const electionDefinition = readElectionTwoPartyPrimaryDefinition();
const { election: primaryElection } = electionDefinition;
const combinedBallotPrimaryDefinition =
  electionCombinedBallotPrimaryFixtures.readElectionDefinition();
const combinedBallotPrimaryElection = combinedBallotPrimaryDefinition.election;
const straightPartyElectionDefinition =
  electionStraightPartyFixtures.readElectionDefinition();
const straightPartyElection = straightPartyElectionDefinition.election;

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
  window.HTMLElement.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  apiMock.assertComplete();
});

const CVR_ID_1 = 'cvr-id-1';
const CVR_ID_2 = 'cvr-id-2';

function makeContestTag(overrides: Partial<CvrContestTag> = {}): CvrContestTag {
  return {
    hasOvervote: false,
    hasUndervote: false,
    hasWriteIn: true,
    hasUnmarkedWriteIn: false,
    hasMarginalMark: false,
    ...overrides,
  };
}

function makeContestAdjudicationData(
  contestId: string,
  tag?: CvrContestTag,
  election: Election = primaryElection
): ContestAdjudicationData {
  const contest = election.contests.find((c) => c.id === contestId);
  if (!contest) {
    throw new Error(`Contest ${contestId} not found`);
  }
  if (contest.type === 'candidate') {
    return {
      contestId,
      options: contest.candidates.map((candidate) => ({
        definition: {
          id: candidate.id,
          contestId,
          type: 'candidate' as const,
          isWriteIn: false,
        },
        scannedVote: false,
        hasMarginalMark: false,
      })),
      tag,
    };
  }
  if (contest.type === 'straight-party') {
    return {
      contestId,
      options: contest.optionIds.map((partyId) => ({
        definition: {
          id: partyId,
          contestId,
          type: 'straight-party' as const,
        },
        scannedVote: false,
        hasMarginalMark: false,
      })),
      tag,
    };
  }
  return {
    contestId,
    options: contest.options.map((option) => ({
      definition: {
        id: option.id,
        contestId,
        type: 'yesno' as const,
      },
      scannedVote: false,
      hasMarginalMark: false,
    })),
    tag,
  };
}

function makeBallotAdjudicationData(
  cvrId: string,
  contests: ContestAdjudicationData[],
  {
    tag = { isBlankBallot: false, hasCrossoverVote: false },
    isResolved = false,
    isEscalated = false,
    adjudicatedContests = [],
  }: {
    tag?: CvrTag;
    isResolved?: boolean;
    isEscalated?: boolean;
    adjudicatedContests?: AdjudicatedCvrContest[];
  } = {}
): BallotAdjudicationData {
  return {
    cvrId,
    contests,
    tag,
    isResolved,
    isEscalated,
    adjudicatedContests,
  };
}

function makeAdjudicatedCvrContest(
  contestId: string,
  optionVotes: Record<string, boolean> = {}
): AdjudicatedCvrContest {
  const adjudicatedContestOptionById: AdjudicatedContestOptions = {};
  for (const [optionId, hasVote] of Object.entries(optionVotes)) {
    adjudicatedContestOptionById[optionId] = {
      type: 'official-option',
      hasVote,
    };
  }
  return { contestId, adjudicatedContestOptionById };
}

function makePendingWriteInRecord(
  contestId: string,
  optionId: string,
  cvrId: string = CVR_ID_1
): WriteInRecord {
  return {
    status: 'pending',
    id: `wir-${contestId}-${optionId}`,
    cvrId,
    contestId,
    electionId: 'e',
    optionId,
  };
}

function addPendingWriteIns(
  contest: ContestAdjudicationData,
  numberOfWriteIns: number,
  recordedSlots: number[]
): void {
  for (let i = 0; i < numberOfWriteIns; i += 1) {
    contest.options.push({
      definition: {
        id: `write-in-${i}`,
        contestId: contest.contestId,
        type: 'candidate' as const,
        isWriteIn: true,
      },
      scannedVote: recordedSlots.includes(i),
      hasMarginalMark: false,
      writeInRecord: recordedSlots.includes(i)
        ? makePendingWriteInRecord(contest.contestId, `write-in-${i}`)
        : undefined,
    });
  }
}

/**
 * Sets up the standard API expectations for rendering the ballot adjudication
 * screen. Returns the mock data for further assertions.
 */
function setupBasicMocks({
  queue = [CVR_ID_1],
  nextCvrId = CVR_ID_1,
  adjudicationData,
  isBmd = true,
  systemSettings,
}: {
  queue?: string[];
  nextCvrId?: string | null;
  adjudicationData: BallotAdjudicationData;
  isBmd?: boolean;
  systemSettings?: SystemSettings;
}) {
  apiMock.expectGetBallotAdjudicationQueue(queue);
  apiMock.expectGetNextCvrIdForBallotAdjudication(nextCvrId);
  apiMock.expectInitialClaimAndLoadBallot(
    { cvrId: adjudicationData.cvrId },
    adjudicationData
  );
  apiMock.expectGetBallotImages({ cvrId: adjudicationData.cvrId }, isBmd);
  apiMock.expectGetWriteInCandidates(
    [],
    adjudicationData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings(systemSettings);
}

function makeHmpbPageLayout(contestIds: string[]): BallotPageLayout {
  return {
    pageSize: { width: 1000, height: 1000 },
    metadata: {
      ballotStyleId: '1M',
      precinctId: 'precinct-1',
      ballotType: BallotType.Precinct,
      ballotHash: 'test-election-hash',
      isTestMode: true,
      pageNumber: 1,
    },
    contests: contestIds.map((contestId) => ({
      contestId,
      bounds: { x: 200, y: 200, width: 600, height: 600 },
      corners: [
        { x: 200, y: 200 },
        { x: 800, y: 200 },
        { x: 200, y: 800 },
        { x: 800, y: 800 },
      ],
      options: [],
    })),
  };
}

function makeHmpbBallotImages(cvrId: string) {
  const ballotCoordinates = { x: 0, y: 0, width: 1000, height: 1000 } as const;
  return {
    cvrId,
    front: {
      type: 'hmpb' as const,
      imageUrl: `mock-front-image-${cvrId}`,
      ballotCoordinates,
      layout: makeHmpbPageLayout(['zoo-council-mammal']),
    },
    back: {
      type: 'hmpb' as const,
      imageUrl: `mock-back-image-${cvrId}`,
      ballotCoordinates,
      layout: makeHmpbPageLayout(['best-animal-mammal']),
    },
  };
}

/**
 * Builds a contest with specific initial/adjudicated vote patterns and an
 * adjudicated record. Returns the contest and the corresponding
 * AdjudicatedCvrContest entry.
 */
function makeContestWithVotes(
  contestId: string,
  initialVoteIndices: number[],
  adjudicatedVoteIndices: number[],
  tagOverrides: Partial<CvrContestTag> = {}
): { contest: ContestAdjudicationData; adjudicated: AdjudicatedCvrContest } {
  const contest = makeContestAdjudicationData(
    contestId,
    makeContestTag({ hasWriteIn: false, ...tagOverrides })
  );
  const optionVotes: Record<string, boolean> = {};
  for (const [i, option] of contest.options.entries()) {
    option.scannedVote = initialVoteIndices.includes(i);
    optionVotes[option.definition.id] = adjudicatedVoteIndices.includes(i);
  }
  const adjudicated = makeAdjudicatedCvrContest(contestId, optionVotes);
  return { contest, adjudicated };
}

function getContestListItem(name: string | RegExp) {
  return within(screen.getByText(name).closest('li')!);
}

test('ballot navigation supports back, skip, exit, and side switching', async () => {
  const CVR_ID_3 = 'cvr-id-3';
  const contestData = [
    makeContestAdjudicationData(
      'zoo-council-mammal',
      makeContestTag({ hasWriteIn: true })
    ),
    makeContestAdjudicationData('best-animal-mammal'),
  ];
  const adjData1 = makeBallotAdjudicationData(CVR_ID_1, contestData);
  const adjData2 = makeBallotAdjudicationData(CVR_ID_2, contestData);
  const adjData3 = makeBallotAdjudicationData(CVR_ID_3, contestData);

  // initial load
  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1, CVR_ID_2, CVR_ID_3]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectGetWriteInCandidates(
    [],
    contestData.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();

  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData1);

  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves(makeHmpbBallotImages(CVR_ID_1));
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_2 })
    .resolves(makeHmpbBallotImages(CVR_ID_2));
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_3 })
    .resolves(makeHmpbBallotImages(CVR_ID_3));

  const history = createMemoryHistory();
  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
    history,
  });

  // starts on first ballot showing front image, no Back button on first ballot
  await screen.findByText(/Ballot ID: cvr-/);
  screen.getByText('Ballot 1 of 3');
  expect(screen.queryByRole('button', { name: /Back/ })).toBeNull();
  const ballotImage = screen.getByRole('img', { name: /ballot/i });
  expect(ballotImage.style.backgroundImage).toContain(
    `mock-front-image-${CVR_ID_1}`
  );

  // switch to back side — the View button for the currently-hidden side is
  // the enabled one
  function enabledViewButton(): HTMLElement {
    const button = screen
      .getAllByRole('button', { name: 'View' })
      .find((b) => !(b as HTMLButtonElement).disabled);
    return assertDefined(button);
  }
  await userEvent.click(enabledViewButton());
  // Re-query inside waitFor so a stale node reference (if React replaces the
  // button across renders) can't hide a successful state flip.
  await waitFor(() =>
    expect(
      screen.getByRole('img', { name: /ballot/i }).style.backgroundImage
    ).toContain(`mock-back-image-${CVR_ID_1}`)
  );

  // switch back to front side
  await userEvent.click(enabledViewButton());
  await waitFor(() =>
    expect(
      screen.getByRole('img', { name: /ballot/i }).style.backgroundImage
    ).toContain(`mock-front-image-${CVR_ID_1}`)
  );

  // skip to second ballot
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_1 });
  apiMock.expectClaimAndLoadBallot({ cvrId: CVR_ID_2 }, adjData2);
  await userEvent.click(screen.getByRole('button', { name: /Skip/ }));
  await screen.findByText('Ballot 2 of 3');
  expect(screen.getByRole('button', { name: /Back/ })).toBeEnabled();

  // skip to third (last) ballot
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_2 });
  apiMock.expectClaimAndLoadBallot({ cvrId: CVR_ID_3 }, adjData3);
  await userEvent.click(screen.getByRole('button', { name: /Skip/ }));
  await screen.findByText('Ballot 3 of 3');

  // back to second ballot — staleTime: 0 triggers a refetch
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_3 });
  apiMock.expectClaimAndLoadBallot({ cvrId: CVR_ID_2 }, adjData2);
  await userEvent.click(screen.getByRole('button', { name: /Back/ }));
  await screen.findByText('Ballot 2 of 3');

  // exit navigates to adjudication start screen
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_2 });
  await userEvent.click(screen.getByRole('button', { name: /Exit/ }));
  await waitFor(() =>
    expect(history.location.pathname).toEqual('/adjudication')
  );
});

test('opens to the back side when the only pending contest is on the back', async () => {
  // Front contest has no tag; back contest is the only one needing adjudication.
  const adjData = makeBallotAdjudicationData(CVR_ID_1, [
    makeContestAdjudicationData('zoo-council-mammal'),
    makeContestAdjudicationData(
      'best-animal-mammal',
      makeContestTag({ hasOvervote: true })
    ),
  ]);

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves(makeHmpbBallotImages(CVR_ID_1));
  apiMock.expectGetWriteInCandidates(
    [],
    adjData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Ballot 1 of 1');
  await waitFor(() =>
    expect(
      screen.getByRole('img', { name: /ballot/i }).style.backgroundImage
    ).toContain(`mock-back-image-${CVR_ID_1}`)
  );

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('flips to the side of the next pending contest, then stays on the side and list position of the last pending contest', async () => {
  // Pending tags on both front (Zoo Council) and back (Best Animal).
  const adjData = makeBallotAdjudicationData(CVR_ID_1, [
    makeContestAdjudicationData(
      'zoo-council-mammal',
      makeContestTag({ hasOvervote: true })
    ),
    makeContestAdjudicationData(
      'best-animal-mammal',
      makeContestTag({ hasOvervote: true })
    ),
  ]);

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves(makeHmpbBallotImages(CVR_ID_1));
  apiMock.expectGetWriteInCandidates(
    [],
    adjData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  // First pending is on the front, so the screen opens to the front.
  await screen.findByText('Ballot 1 of 1');
  await waitFor(() =>
    expect(
      screen.getByRole('img', { name: /ballot/i }).style.backgroundImage
    ).toContain(`mock-front-image-${CVR_ID_1}`)
  );

  // Confirm the front contest -> next pending is on the back -> flip to back.
  await userEvent.click(screen.getByText('Zoo Council'));
  await screen.findByRole('button', { name: /Confirm/ });
  await userEvent.click(screen.getByRole('checkbox', { name: /lion/i }));
  await userEvent.click(screen.getByRole('button', { name: /Confirm/ }));
  await waitFor(() =>
    expect(
      screen.getByRole('img', { name: /ballot/i }).style.backgroundImage
    ).toContain(`mock-back-image-${CVR_ID_1}`)
  );

  // Confirm the back contest -> nothing pending -> stays on the back.
  await userEvent.click(screen.getByText('Best Animal'));
  await screen.findByRole('button', { name: /Confirm/ });
  await userEvent.click(screen.getByRole('checkbox', { name: /horse/i }));
  const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
  await userEvent.click(screen.getByRole('button', { name: /Confirm/ }));
  await screen.findByText('Best Animal');
  expect(
    screen.getByRole('img', { name: /ballot/i }).style.backgroundImage
  ).toContain(`mock-back-image-${CVR_ID_1}`);
  expect(scrollIntoView.mock.contexts).toContain(
    screen.getByText('Best Animal').closest('li')
  );

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test.each([
  {
    side: 'front',
    contestId: 'zoo-council-mammal',
    contestTitle: 'Zoo Council',
    otherContestId: 'best-animal-mammal',
    optionToSelect: /lion/i,
  },
  {
    side: 'back',
    contestId: 'best-animal-mammal',
    contestTitle: 'Best Animal',
    otherContestId: 'zoo-council-mammal',
    optionToSelect: /horse/i,
  },
] as const)(
  'shows the side and list position of the last pending contest after adjudicating it, even if it was opened while viewing the other side ($side)',
  async ({ side, contestId, contestTitle, otherContestId, optionToSelect }) => {
    const adjData = makeBallotAdjudicationData(CVR_ID_1, [
      makeContestAdjudicationData(otherContestId),
      makeContestAdjudicationData(
        contestId,
        makeContestTag({ hasOvervote: true })
      ),
    ]);

    apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
    apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
    apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
    apiMock.apiClient.getBallotImages
      .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
      .resolves(makeHmpbBallotImages(CVR_ID_1));
    apiMock.expectGetWriteInCandidates(
      [],
      adjData.contests.map((c) => c.contestId)
    );
    apiMock.expectGetSystemSettings();

    renderInAppContext(<BallotAdjudicationScreenWrapper />, {
      electionDefinition,
      apiMock,
    });

    await screen.findByText('Ballot 1 of 1');
    const otherSide = side === 'front' ? 'back' : 'front';
    const otherSideViewButton = assertDefined(
      screen
        .getAllByRole('button', { name: 'View' })
        .find((b) => !(b as HTMLButtonElement).disabled)
    );
    await userEvent.click(otherSideViewButton);
    await waitFor(() =>
      expect(
        screen.getByRole('img', { name: /ballot/i }).style.backgroundImage
      ).toContain(`mock-${otherSide}-image-${CVR_ID_1}`)
    );

    await userEvent.click(screen.getByText(contestTitle));
    await screen.findByRole('button', { name: /Confirm/ });
    await userEvent.click(
      screen.getByRole('checkbox', { name: optionToSelect })
    );
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    await userEvent.click(screen.getByRole('button', { name: /Confirm/ }));
    await screen.findByText(contestTitle);
    expect(
      screen.getByRole('img', { name: /ballot/i }).style.backgroundImage
    ).toContain(`mock-${side}-image-${CVR_ID_1}`);
    expect(scrollIntoView.mock.contexts).toContain(
      screen.getByText(contestTitle).closest('li')
    );

    apiMock.apiClient.releaseBallotAdjudicationClaim
      .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
      .resolves();
  }
);
test('escalated-only queue shows the escalation banner and advances within escalated ballots', async () => {
  const adjData = makeBallotAdjudicationData(
    CVR_ID_1,
    [
      makeContestAdjudicationData(
        'zoo-council-mammal',
        makeContestTag({ hasOvervote: true })
      ),
    ],
    {
      isEscalated: true,
      adjudicatedContests: [makeAdjudicatedCvrContest('zoo-council-mammal')],
    }
  );
  const history = createMemoryHistory({
    initialEntries: [routerPaths.ballotAdjudicationEscalated],
  });

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1], {
    escalatedOnly: true,
  });
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1, undefined, {
    escalatedOnly: true,
  });
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.expectGetBallotImages({ cvrId: CVR_ID_1 }, true);
  apiMock.expectGetWriteInCandidates(
    [],
    adjData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();

  renderInAppContext(
    <Switch>
      <Route path={routerPaths.ballotAdjudicationEscalated}>
        <BallotAdjudicationScreenWrapper escalatedOnly />
      </Route>
      <Route
        path={routerPaths.adjudication}
        component={AdjudicationStartScreen}
      />
    </Switch>,
    { electionDefinition, apiMock, history }
  );

  await screen.findByText(/Ballot ID/);
  screen.getByText('Escalated for election manager review');
  screen.getByText('Ballot 1 of 1');

  apiMock.expectAdjudicateCvr({
    cvrId: CVR_ID_1,
    contests: [makeAdjudicatedCvrContest('zoo-council-mammal')],
  });
  apiMock.expectGetBallotAdjudicationQueue([], { escalatedOnly: true });
  apiMock.expectGetBallotAdjudicationQueueMetadata({
    totalTally: 1,
    pendingTally: 0,
    escalatedPendingTally: 0,
  });
  apiMock.expectGetNextCvrIdForBallotAdjudication(null, CVR_ID_1, {
    escalatedOnly: true,
  });
  apiMock.expectGetCastVoteRecordFiles([]);
  apiMock.apiClient.getQualifiedWriteInCandidates
    .expectRepeatedCallsWith()
    .resolves([]);
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_1 });
  await userEvent.click(screen.getByRole('button', { name: /Accept/ }));

  await waitFor(() =>
    expect(history.location.pathname).toEqual(routerPaths.adjudication)
  );
  await screen.findByText('Load CVRs to begin adjudication.');
});

test('escalate action confirms before escalating and warns about unsaved adjudications', async () => {
  const adjData = makeBallotAdjudicationData(CVR_ID_1, [
    makeContestAdjudicationData(
      'zoo-council-mammal',
      makeContestTag({ hasOvervote: true })
    ),
  ]);
  const onEscalate = vi.fn();
  renderInAppContext(
    <BallotAdjudicationScreen
      cvrId={CVR_ID_1}
      ballotAdjudicationData={adjData}
      ballotImages={makeHmpbBallotImages(CVR_ID_1)}
      writeInCandidates={[]}
      systemSettings={DEFAULT_SYSTEM_SETTINGS}
      onAccept={vi.fn()}
      onAcceptDone={vi.fn()}
      onEscalate={onEscalate}
      onExit={vi.fn()}
    />,
    { electionDefinition, apiMock }
  );

  await screen.findByRole('button', { name: /Escalate/ });
  expect(
    screen.queryByRole('button', { name: /Skip/ })
  ).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: /Escalate/ }));
  let modal = await screen.findByRole('alertdialog');
  within(modal).getByText(
    'Are you sure you want to escalate this ballot for election manager review?'
  );
  expect(
    within(modal).queryByText(/will be discarded/)
  ).not.toBeInTheDocument();
  await userEvent.click(within(modal).getByRole('button', { name: 'Cancel' }));
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  );
  expect(onEscalate).not.toHaveBeenCalled();

  await userEvent.click(screen.getByText('Zoo Council'));
  await screen.findByRole('button', { name: /Confirm/ });
  await userEvent.click(screen.getByRole('checkbox', { name: /lion/i }));
  await userEvent.click(screen.getByRole('button', { name: /Confirm/ }));

  await userEvent.click(
    await screen.findByRole('button', { name: /Escalate/ })
  );
  modal = await screen.findByRole('alertdialog');
  within(modal).getByText(
    'Your unsaved adjudications for this ballot will be discarded.'
  );
  expect(screen.queryByText('Unsaved Changes')).not.toBeInTheDocument();
  await userEvent.click(
    within(modal).getByRole('button', { name: /Escalate/ })
  );
  await waitFor(() => expect(onEscalate).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

test('skip / back / exit prompt to discard when the user has unsaved adjudications', async () => {
  const adjData2 = makeBallotAdjudicationData(CVR_ID_2, [
    makeContestAdjudicationData(
      'zoo-council-mammal',
      makeContestTag({ hasOvervote: true })
    ),
  ]);
  const adjData1 = makeBallotAdjudicationData(CVR_ID_1, [
    makeContestAdjudicationData('zoo-council-mammal'),
  ]);

  // Start at ballot 2 of 2 so Skip, Back, and Exit are all visible
  // (Back only renders past the first ballot in the queue).
  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1, CVR_ID_2]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_2);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_2 }, adjData2);
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_2 })
    .resolves(makeHmpbBallotImages(CVR_ID_2));
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves(makeHmpbBallotImages(CVR_ID_1));
  apiMock.expectGetWriteInCandidates(
    [],
    adjData2.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Ballot 2 of 2');

  await userEvent.click(screen.getByText('Zoo Council'));
  await screen.findByRole('button', { name: /Confirm/ });
  await userEvent.click(screen.getByRole('checkbox', { name: /lion/i }));
  await userEvent.click(screen.getByRole('button', { name: /Confirm/ }));
  await screen.findByText('Ballot 2 of 2');

  // Skip with un-Accepted edits prompts the discard modal; modal Back
  // keeps the user on this ballot and preserves the buffer.
  await userEvent.click(screen.getByRole('button', { name: /Skip/ }));
  await screen.findByText('Unsaved Changes');
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => {
    expect(screen.queryByText('Unsaved Changes')).not.toBeInTheDocument();
  });

  // Exit triggers the same prompt; modal Back again preserves the buffer.
  await userEvent.click(screen.getByRole('button', { name: /Exit/ }));
  await screen.findByText('Unsaved Changes');
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => {
    expect(screen.queryByText('Unsaved Changes')).not.toBeInTheDocument();
  });

  // Back triggers the prompt; this time Discard clears the buffer and
  // navigation proceeds to ballot 1.
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_2 });
  apiMock.expectClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData1);
  await userEvent.click(screen.getByRole('button', { name: /^Back$/ }));
  await screen.findByText('Unsaved Changes');
  await userEvent.click(screen.getByRole('button', { name: /Discard/ }));
  await screen.findByText('Ballot 1 of 2');

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('re-opening a Confirmed contest preserves the in-progress adjudication', async () => {
  const adjData = makeBallotAdjudicationData(CVR_ID_1, [
    makeContestAdjudicationData(
      'zoo-council-mammal',
      makeContestTag({ hasOvervote: true })
    ),
  ]);

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves(makeHmpbBallotImages(CVR_ID_1));
  apiMock.expectGetWriteInCandidates(
    [],
    adjData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();
  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText(/Ballot ID/);

  await userEvent.click(screen.getByText('Zoo Council'));
  await screen.findByRole('button', { name: /Confirm/ });
  expect(screen.getByRole('checkbox', { name: /lion/i })).not.toBeChecked();
  await userEvent.click(screen.getByRole('checkbox', { name: /lion/i }));
  expect(screen.getByRole('checkbox', { name: /lion/i })).toBeChecked();
  await userEvent.click(screen.getByRole('button', { name: /Confirm/ }));
  await screen.findByText('Ballot 1 of 1');

  // Re-open the same contest and verify the lion vote is still selected.
  await userEvent.click(screen.getByText('Zoo Council'));
  await screen.findByRole('button', { name: /Confirm/ });
  expect(screen.getByRole('checkbox', { name: /lion/i })).toBeChecked();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('accept button state depends on contest resolution', async () => {
  // disabled when unresolved write-ins exist
  const unresolvedAdjData = makeBallotAdjudicationData(CVR_ID_1, [
    makeContestAdjudicationData(
      'zoo-council-mammal',
      makeContestTag({ hasWriteIn: true })
    ),
  ]);
  setupBasicMocks({ adjudicationData: unresolvedAdjData });

  const { unmount } = renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText(/Ballot ID/);
  expect(screen.getByRole('button', { name: /Accept/ })).toBeDisabled();
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_1 });
  unmount();

  // enabled when all contests resolved
  apiMock = createApiMock();
  const resolvedAdjData = makeBallotAdjudicationData(
    CVR_ID_1,
    [makeContestAdjudicationData('zoo-council-mammal', makeContestTag({}))],
    {
      adjudicatedContests: [makeAdjudicatedCvrContest('zoo-council-mammal')],
    }
  );
  setupBasicMocks({ adjudicationData: resolvedAdjData, nextCvrId: null });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText(/Ballot ID/);
  expect(screen.getByRole('button', { name: /Accept/ })).toBeEnabled();
  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('confirmation modal back returns and accept anyway resolves and navigates to start screen', async () => {
  const adjData = makeBallotAdjudicationData(CVR_ID_1, [
    makeContestAdjudicationData(
      'zoo-council-mammal',
      makeContestTag({
        hasWriteIn: false,
        hasUndervote: true,
      })
    ),
  ]);

  const history = createMemoryHistory({
    initialEntries: [routerPaths.ballotAdjudication],
  });

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.expectGetBallotImages({ cvrId: CVR_ID_1 }, true);
  apiMock.expectGetWriteInCandidates(
    [],
    adjData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();

  renderInAppContext(
    <Switch>
      <Route
        path={routerPaths.ballotAdjudication}
        component={BallotAdjudicationScreenWrapper}
      />
      <Route
        path={routerPaths.adjudication}
        component={AdjudicationStartScreen}
      />
    </Switch>,
    {
      electionDefinition,
      apiMock,
      history,
    }
  );

  await screen.findByText(/Ballot ID/);

  // click Accept -> modal appears
  await userEvent.click(screen.getByRole('button', { name: /Accept/ }));
  await screen.findByText('Incomplete Adjudication');

  // click Back in modal -> returns to ballot screen
  const modal = screen.getByRole('alertdialog');
  await userEvent.click(within(modal).getByRole('button', { name: 'Back' }));
  await waitFor(() => {
    expect(screen.queryByText('Incomplete Adjudication')).toBeNull();
  });
  screen.getByText(/Ballot ID/);

  // click Accept again -> modal reappears
  await userEvent.click(screen.getByRole('button', { name: /Accept/ }));
  await screen.findByText('Incomplete Adjudication');

  // click Accept Anyway -> resolves ballot and navigates to start screen
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_1 });
  apiMock.expectAdjudicateCvr({ cvrId: CVR_ID_1, contests: [] });
  // invalidated queries refetch after resolve
  apiMock.expectGetBallotAdjudicationQueue([]);
  apiMock.expectGetBallotAdjudicationQueueMetadata({
    totalTally: 1,
    pendingTally: 0,
    escalatedPendingTally: 0,
  });
  apiMock.expectGetNextCvrIdForBallotAdjudication(null, CVR_ID_1);
  // start screen fetches
  apiMock.expectGetCastVoteRecordFiles([
    {
      id: 'file-1',
      electionId: 'election-1',
      filename: 'test.jsonl',
      exportTimestamp: new Date().toISOString(),
      numCvrsImported: 1,
      numCvrsNotInEarlierImports: 1,
      numCvrsOnlyInThisImport: 1,
      pollingPlaceIds: ['precinct-1-polling-place'],
      precinctIds: ['precinct-1'],
      source: 'usb',
      scannerIds: ['scanner-1'],
      sha256Hash: 'hash',
      createdAt: new Date().toISOString(),
    },
  ]);
  apiMock.apiClient.getQualifiedWriteInCandidates
    .expectRepeatedCallsWith()
    .resolves([]);

  await userEvent.click(screen.getByRole('button', { name: 'Accept Anyway' }));

  // verify start screen shows the completed state
  await screen.findByText('All ballots adjudicated');
});

test('clicking a contest opens contest adjudication screen', async () => {
  const adjData = makeBallotAdjudicationData(CVR_ID_1, [
    makeContestAdjudicationData(
      'zoo-council-mammal',
      makeContestTag({ hasWriteIn: true })
    ),
    makeContestAdjudicationData('best-animal-mammal'),
  ]);

  // Use HMPB images so zoo-council-mammal is on front, best-animal-mammal on back
  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves(makeHmpbBallotImages(CVR_ID_1));
  apiMock.expectGetWriteInCandidates(
    [],
    adjData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Zoo Council');

  // click front-side contest to open contest adjudication
  await userEvent.click(screen.getByText('Zoo Council'));
  await screen.findByText(/Votes cast:/);

  // cancel returns to ballot adjudication screen
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await screen.findByText('Zoo Council');
  screen.getByText('Best Animal');

  // click back-side contest to open contest adjudication with side='back'
  await userEvent.click(screen.getByText('Best Animal'));
  await screen.findByText(/Votes cast:/);

  // cancel returns to ballot adjudication screen
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await screen.findByText('Zoo Council');

  // keyboard: pressing an unrelated key does nothing
  const zooCouncilItem = screen.getByText('Zoo Council').closest('li')!;
  fireEvent.keyDown(zooCouncilItem, { key: 'a' });
  screen.getByText('Zoo Council'); // still on ballot screen

  // keyboard: repeated Enter is ignored
  fireEvent.keyDown(zooCouncilItem, { key: 'Enter', repeat: true });
  screen.getByText('Zoo Council'); // still on ballot screen

  // keyboard: Enter opens contest adjudication (data cached from first visit)
  fireEvent.keyDown(zooCouncilItem, { key: 'Enter' });
  await screen.findByText(/Votes cast:/);
  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('contest hover highlights pending yellow, resolved purple, and back-side no highlight', async () => {
  const adjData = makeBallotAdjudicationData(
    CVR_ID_1,
    [
      // front contest, pending (unresolved write-in) -> yellow highlight
      makeContestAdjudicationData(
        'zoo-council-mammal',
        makeContestTag({
          hasWriteIn: true,
        })
      ),
      // front contest, resolved -> purple highlight
      makeContestAdjudicationData(
        'best-animal-mammal',
        makeContestTag({
          hasWriteIn: true,
        })
      ),
      // back contest, pending -> no highlight when viewing front
      makeContestAdjudicationData(
        'new-zoo-either',
        makeContestTag({
          hasWriteIn: true,
        })
      ),
    ],
    {
      adjudicatedContests: [makeAdjudicatedCvrContest('best-animal-mammal')],
    }
  );

  const ballotCoordinates: Rect = { x: 0, y: 0, width: 1000, height: 1000 };
  const ballotImages: BallotImages = {
    cvrId: CVR_ID_1,
    front: {
      type: 'hmpb' as const,
      imageUrl: 'mock-front-image',
      ballotCoordinates,
      layout: makeHmpbPageLayout(['zoo-council-mammal', 'best-animal-mammal']),
    },
    back: {
      type: 'hmpb' as const,
      imageUrl: 'mock-back-image',
      ballotCoordinates,
      layout: makeHmpbPageLayout(['new-zoo-either']),
    },
  };

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves(ballotImages);
  apiMock.expectGetWriteInCandidates(
    [],
    adjData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Zoo Council');

  const ballotImage = screen.getByRole('img', { name: /ballot/i });

  function getHighlightOverlay(): HTMLElement | null {
    // the highlight overlay is a child div of the ballot image container
    return ballotImage.querySelector('div');
  }

  // no highlight initially
  expect(getHighlightOverlay()).toBeNull();

  // hover over pending front contest -> orange/warning highlight
  const zooCouncilItem = screen.getByText('Zoo Council').closest('li')!;
  fireEvent.mouseEnter(zooCouncilItem);
  const warningHighlight = getHighlightOverlay();
  expect(warningHighlight).not.toBeNull();
  expect(warningHighlight).toHaveStyle({
    backgroundColor: HIGHLIGHT_WARNING_BACKGROUND,
  });

  // mouse leave clears highlight
  fireEvent.mouseLeave(zooCouncilItem);
  expect(getHighlightOverlay()).toBeNull();

  // hover over resolved front contest -> purple highlight
  const bestAnimalItem = screen.getByText('Best Animal').closest('li')!;
  fireEvent.mouseEnter(bestAnimalItem);
  const resolvedHighlight = getHighlightOverlay();
  expect(resolvedHighlight).not.toBeNull();
  expect(resolvedHighlight).toHaveStyle({
    backgroundColor: HIGHLIGHT_PRIMARY_BACKGROUND,
  });
  fireEvent.mouseLeave(bestAnimalItem);

  // hover over back-side contest while viewing front -> no highlight
  const ballotMeasureItem = screen
    .getByText('Ballot Measure 1 - Part 1')
    .closest('li')!;
  fireEvent.mouseEnter(ballotMeasureItem);
  expect(getHighlightOverlay()).toBeNull();
  fireEvent.mouseLeave(ballotMeasureItem);
  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('hovering a crossover voted contest shows the warning highlight', async () => {
  const demContest = makeContestAdjudicationData(
    'governor-democratic',
    undefined,
    combinedBallotPrimaryElection
  );
  demContest.options[0]!.scannedVote = true; // alice-jones
  const repContest = makeContestAdjudicationData(
    'governor-republican',
    undefined,
    combinedBallotPrimaryElection
  );
  repContest.options[0]!.scannedVote = true; // dave-wilson
  const adjData = makeBallotAdjudicationData(
    CVR_ID_1,
    [demContest, repContest],
    { tag: { isBlankBallot: false, hasCrossoverVote: true } }
  );

  const ballotCoordinates: Rect = { x: 0, y: 0, width: 1000, height: 1000 };
  const ballotImages: BallotImages = {
    cvrId: CVR_ID_1,
    front: {
      type: 'hmpb' as const,
      imageUrl: 'mock-front-image',
      ballotCoordinates,
      layout: makeHmpbPageLayout([
        'governor-democratic',
        'governor-republican',
      ]),
    },
    back: {
      type: 'hmpb' as const,
      imageUrl: 'mock-back-image',
      ballotCoordinates,
      layout: makeHmpbPageLayout([]),
    },
  };

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves(ballotImages);
  apiMock.expectGetWriteInCandidates(
    [],
    adjData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition: combinedBallotPrimaryDefinition,
    apiMock,
  });

  await screen.findByText('Crossover Voting Detected');
  const ballotImage = screen.getByRole('img', { name: /ballot/i });
  function getHighlightOverlay(): HTMLElement | null {
    return ballotImage.querySelector('div');
  }

  expect(getHighlightOverlay()).toBeNull();
  const demGovernorItem = screen.getByText(/Democratic Party/).closest('li')!;
  fireEvent.mouseEnter(demGovernorItem);
  const highlight = getHighlightOverlay();
  expect(highlight).not.toBeNull();
  expect(highlight).toHaveStyle({
    backgroundColor: HIGHLIGHT_WARNING_BACKGROUND,
  });
  fireEvent.mouseLeave(demGovernorItem);

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('accept advances to next ballot and blank ballot callout states', async () => {
  const CVR_ID_3 = 'cvr-id-3';

  // Ballot 1: resolved non-blank ballot
  const adjData1 = makeBallotAdjudicationData(
    CVR_ID_1,
    [makeContestAdjudicationData('zoo-council-mammal')],
    { isResolved: true }
  );

  // Ballot 2: unresolved blank ballot (no adjudicated votes)
  const adjData2Unresolved = makeBallotAdjudicationData(
    CVR_ID_2,
    [
      makeContestAdjudicationData(
        'zoo-council-mammal',
        makeContestTag({
          hasWriteIn: false,
          hasUndervote: true,
        })
      ),
    ],
    { tag: { isBlankBallot: true, hasCrossoverVote: false } }
  );

  // (Ballot 2's resolved form is no longer needed in this test — the
  // wrapper doesn't refetch it after adjudicate; navigateAcceptNext
  // moves straight to ballot 3.)

  // Ballot 3: blank ballot with an adjudicated vote on one option
  const zooCouncilContest = makeContestAdjudicationData('zoo-council-mammal');
  const adjData3 = makeBallotAdjudicationData(CVR_ID_3, [zooCouncilContest], {
    tag: { isBlankBallot: true, hasCrossoverVote: false },
    isResolved: true,
    adjudicatedContests: [
      makeAdjudicatedCvrContest('zoo-council-mammal', {
        [zooCouncilContest.options[0]!.definition.id]: true,
      }),
    ],
  });

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1, CVR_ID_2, CVR_ID_3]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData1);
  apiMock.expectGetWriteInCandidates(
    [],
    adjData1.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves(makeHmpbBallotImages(CVR_ID_1));
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_2 })
    .resolves(makeHmpbBallotImages(CVR_ID_2));
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_3 })
    .resolves(makeHmpbBallotImages(CVR_ID_3));

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  // Ballot 1: resolved non-blank, accept advances to ballot 2
  await screen.findByText('Ballot 1 of 3');
  expect(screen.queryByText(/Blank Ballot/)).toBeNull();

  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_1 });
  apiMock.expectAdjudicateCvr({ cvrId: CVR_ID_1, contests: [] });
  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1, CVR_ID_2, CVR_ID_3]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_2, CVR_ID_1);
  apiMock.expectClaimAndLoadBallot({ cvrId: CVR_ID_2 }, adjData2Unresolved);
  await userEvent.click(screen.getByRole('button', { name: /Accept/ }));

  // Ballot 2: blank, unresolved -> "Blank Ballot Detected"
  await screen.findByText('Ballot 2 of 3');
  await screen.findByText('Blank Ballot Detected');

  // Blank ballot callout has a View button to switch sides
  const ballotImage = screen.getByRole('img', { name: /ballot/i });
  expect(ballotImage.style.backgroundImage).toContain(
    `mock-front-image-${CVR_ID_2}`
  );
  await userEvent.click(screen.getByRole('button', { name: 'View Back' }));
  expect(ballotImage.style.backgroundImage).toContain(
    `mock-back-image-${CVR_ID_2}`
  );
  await userEvent.click(screen.getByRole('button', { name: 'View Front' }));
  expect(ballotImage.style.backgroundImage).toContain(
    `mock-front-image-${CVR_ID_2}`
  );

  // Blank ballot with only undervotes counts as allResolved, so Accept
  // directly resolves without a confirmation modal
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_2 });
  apiMock.expectAdjudicateCvr({ cvrId: CVR_ID_2, contests: [] });
  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1, CVR_ID_2, CVR_ID_3]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_3, CVR_ID_2);
  apiMock.expectClaimAndLoadBallot({ cvrId: CVR_ID_3 }, adjData3);
  await userEvent.click(screen.getByRole('button', { name: /Accept/ }));

  // Ballot 3: blank with adjudicated vote -> "Blank Ballot Resolved"
  await screen.findByText('Ballot 3 of 3');
  await screen.findByText('Blank Ballot Resolved');
  screen.getByText('At least one contest now has a valid vote');
  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_3 })
    .resolves();
});

test('accept on the last ballot wraps back to an earlier unresolved ballot', async () => {
  // Two ballots in the queue, with the host positioned on the LAST one
  // (CVR_ID_2). CVR_ID_1 was Skipped earlier, so it's still unresolved.
  // Accepting the last ballot must loop back to CVR_ID_1 rather than exit.
  function bmdImages(cvrId: string): BallotImages {
    const ballotCoordinates: Rect = { x: 0, y: 0, width: 1000, height: 1000 };
    return {
      cvrId,
      front: { type: 'bmd', imageUrl: `mock-${cvrId}`, ballotCoordinates },
      back: { type: 'bmd', imageUrl: `mock-${cvrId}`, ballotCoordinates },
    };
  }

  const adjData1 = makeBallotAdjudicationData(
    CVR_ID_1,
    [makeContestAdjudicationData('zoo-council-mammal')],
    { isResolved: true }
  );
  const adjData2 = makeBallotAdjudicationData(
    CVR_ID_2,
    [makeContestAdjudicationData('zoo-council-mammal')],
    { isResolved: true }
  );

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1, CVR_ID_2]);
  // The bare "next ballot" query positions the host on the last ballot.
  apiMock.apiClient.getNextCvrIdForBallotAdjudication
    .expectCallWith()
    .resolves(CVR_ID_2);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_2 }, adjData2);
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_2 })
    .resolves(bmdImages(CVR_ID_2));
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves(bmdImages(CVR_ID_1));
  apiMock.expectGetWriteInCandidates(
    [],
    adjData2.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Ballot 2 of 2');

  // Accept the last ballot. Nothing comes after it, but CVR_ID_1 is still
  // unresolved, so navigateAcceptNext re-queries without a cursor and loops
  // back to CVR_ID_1 instead of exiting adjudication.
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_2 });
  apiMock.expectAdjudicateCvr({ cvrId: CVR_ID_2, contests: [] });
  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1, CVR_ID_2]);
  // The backend wraps around, so the single after-current lookup returns
  // CVR_ID_1 directly.
  apiMock.apiClient.getNextCvrIdForBallotAdjudication
    .expectCallWith({ afterCvrId: CVR_ID_2 })
    .resolves(CVR_ID_1);
  apiMock.expectClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData1);

  await userEvent.click(screen.getByRole('button', { name: /Accept/ }));

  await screen.findByText('Ballot 1 of 2');

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('contest list shows correct status line captions', async () => {
  const contestEntries = [
    // best-animal-mammal: 1 seat. 2 initial → 2 adjudicated = Overvote Confirmed
    makeContestWithVotes('best-animal-mammal', [0, 1], [0, 1], {
      hasOvervote: true,
    }),
    // best-animal-fish: 1 seat. 0 initial → 0 adjudicated = Undervote Confirmed
    makeContestWithVotes('best-animal-fish', [], [], { hasUndervote: true }),
    // zoo-council-mammal: 3 seats. 4 initial → 3 adjudicated = Overvote Resolved
    makeContestWithVotes('zoo-council-mammal', [0, 1, 2, 3], [0, 1, 2], {
      hasOvervote: true,
    }),
    // aquarium-council-fish: 2 seats. 3 initial → 1 adjudicated =
    //   Overvote Resolved; Undervote Created
    makeContestWithVotes('aquarium-council-fish', [0, 1, 2], [0], {
      hasOvervote: true,
    }),
    // new-zoo-either: yesno, 1 vote. 0 initial → 2 adjudicated = Overvote Created
    makeContestWithVotes('new-zoo-either', [], [0, 1]),
    // new-zoo-pick: yesno, 1 vote. 0 initial → 1 adjudicated = Undervote Resolved
    makeContestWithVotes('new-zoo-pick', [], [0], { hasUndervote: true }),
    // fishing: yesno, 1 vote. 1 initial → 0 adjudicated = Undervote Created
    makeContestWithVotes('fishing', [0], [], { hasUndervote: true }),
  ];
  const adjData = makeBallotAdjudicationData(
    CVR_ID_1,
    contestEntries.map((e) => e.contest),
    { adjudicatedContests: contestEntries.map((e) => e.adjudicated) }
  );

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.expectGetBallotImages({ cvrId: CVR_ID_1 }, true);
  apiMock.expectGetWriteInCandidates(
    [],
    adjData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings({
    ...DEFAULT_SYSTEM_SETTINGS,
    adminAdjudicationReasons: [AdjudicationReason.Undervote],
  });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findAllByText('Best Animal');

  function contestItems(name: string) {
    return screen.getAllByText(name).map((el) => within(el.closest('li')!));
  }

  // best-animal-mammal: Overvote confirmed
  const [bestAnimalMammal, bestAnimalFish] = contestItems('Best Animal');
  bestAnimalMammal!.getByText('Overvote confirmed');

  // best-animal-fish: Undervote confirmed
  bestAnimalFish!.getByText('Undervote confirmed');

  // zoo-council-mammal: Overvote resolved
  const [zooCouncil, aquariumCouncil] = contestItems('Zoo Council');
  zooCouncil!.getByText('Overvote resolved');

  // aquarium-council-fish: Overvote resolved; undervote created
  aquariumCouncil!.getByText('Overvote resolved; undervote created');

  // new-zoo-either: Overvote created
  getContestListItem('Ballot Measure 1 - Part 1').getByText('Overvote created');

  // new-zoo-pick: Undervote resolved
  getContestListItem('Ballot Measure 1 - Part 2').getByText(
    'Undervote resolved'
  );

  // fishing: Undervote created
  getContestListItem('Ballot Measure 3').getByText('Undervote created');
  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('contest list suppresses undervote captions when not in system settings', async () => {
  const contestEntries = [
    // best-animal-mammal: 1 seat. 2 initial → 2 adjudicated = Overvote Confirmed
    // (overvote captions should still show)
    makeContestWithVotes('best-animal-mammal', [0, 1], [0, 1], {
      hasOvervote: true,
    }),
    // new-zoo-pick: yesno, 1 vote. 0 initial → 1 adjudicated
    // "Undervote Resolved" when enabled, suppressed when disabled
    makeContestWithVotes('new-zoo-pick', [], [0], { hasUndervote: true }),
    // fishing: yesno, 1 vote. 1 initial → 0 adjudicated
    // "Undervote Created" when enabled, suppressed when disabled
    makeContestWithVotes('fishing', [0], [], { hasUndervote: true }),
  ];
  const adjData = makeBallotAdjudicationData(
    CVR_ID_1,
    contestEntries.map((e) => e.contest),
    { adjudicatedContests: contestEntries.map((e) => e.adjudicated) }
  );

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.expectGetBallotImages({ cvrId: CVR_ID_1 }, true);
  apiMock.expectGetWriteInCandidates(
    [],
    adjData.contests.map((c) => c.contestId)
  );
  // Default system settings — no AdjudicationReason.Undervote
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Best Animal');

  // Overvote caption still shows
  getContestListItem('Best Animal').getByText('Overvote confirmed');

  // Undervote captions are suppressed
  expect(
    getContestListItem('Ballot Measure 1 - Part 2').queryByText(
      'Undervote resolved'
    )
  ).toBeNull();
  expect(
    getContestListItem('Ballot Measure 3').queryByText('Undervote created')
  ).toBeNull();
  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('contest list shows correct option resolution bullets', async () => {
  const WRITE_IN_CANDIDATE_ID = 'write-in-candidate-1';
  const WRITE_IN_CANDIDATE_NAME = 'Mickey Mouse';

  // zoo-council-mammal: 4 official candidates + 3 write-in options
  const zooCouncil = makeContestAdjudicationData(
    'zoo-council-mammal',
    makeContestTag({
      hasWriteIn: true,
      hasUnmarkedWriteIn: true,
      hasMarginalMark: true,
    })
  );

  // Add write-in options
  const writeInBase = {
    contestId: 'zoo-council-mammal',
    cvrId: CVR_ID_1,
    electionId: 'e',
  } as const;
  zooCouncil.options.push(
    {
      definition: {
        id: 'write-in-0',
        contestId: 'zoo-council-mammal',
        type: 'candidate' as const,
        isWriteIn: true,
      },
      scannedVote: true,
      hasMarginalMark: false,
      writeInRecord: {
        id: 'wr-0',
        optionId: 'write-in-0',
        status: 'adjudicated' as const,
        adjudicationType: 'official-candidate' as const,
        candidateId: 'zebra',
        ...writeInBase,
      },
    },
    {
      definition: {
        id: 'write-in-1',
        contestId: 'zoo-council-mammal',
        type: 'candidate' as const,
        isWriteIn: true,
      },
      scannedVote: true,
      hasMarginalMark: false,
      writeInRecord: {
        id: 'wr-1',
        optionId: 'write-in-1',
        status: 'adjudicated' as const,
        adjudicationType: 'write-in-candidate' as const,
        candidateId: WRITE_IN_CANDIDATE_ID,
        ...writeInBase,
      },
    },
    {
      definition: {
        id: 'write-in-2',
        contestId: 'zoo-council-mammal',
        type: 'candidate' as const,
        isWriteIn: true,
      },
      scannedVote: true,
      hasMarginalMark: false,
      writeInRecord: {
        id: 'wr-2',
        optionId: 'write-in-2',
        status: 'adjudicated' as const,
        adjudicationType: 'invalid' as const,
        ...writeInBase,
      },
    },
    {
      definition: {
        id: 'write-in-3',
        contestId: 'zoo-council-mammal',
        type: 'candidate' as const,
        isWriteIn: true,
      },
      scannedVote: true,
      hasMarginalMark: false,
      writeInRecord: {
        id: 'wr-3',
        optionId: 'write-in-3',
        status: 'adjudicated' as const,
        adjudicationType: 'invalid' as const,
        isUnmarked: true,
        ...writeInBase,
      },
    }
  );

  // Marginal mark on first two candidates (one valid, one invalid)
  zooCouncil.options[0]!.hasMarginalMark = true;
  zooCouncil.options[0]!.scannedVote = true;
  zooCouncil.options[1]!.hasMarginalMark = true;
  zooCouncil.options[1]!.scannedVote = false;

  // best-animal-mammal: vote adjudication bullets (no marginal marks, no write-ins)
  const bestAnimal = makeContestAdjudicationData(
    'best-animal-mammal',
    makeContestTag({
      hasWriteIn: false,
    })
  );
  // Mark adjudicated as Invalid (scannedVote=true, adjudicatedVote=false)
  bestAnimal.options[1]!.scannedVote = true;

  const adjData = makeBallotAdjudicationData(
    CVR_ID_1,
    [zooCouncil, bestAnimal],
    {
      adjudicatedContests: [
        {
          contestId: 'zoo-council-mammal',
          adjudicatedContestOptionById: {
            // Marginal marks - official options
            [zooCouncil.options[0]!.definition.id]: {
              type: 'official-option',
              hasVote: true,
            },
            [zooCouncil.options[1]!.definition.id]: {
              type: 'official-option',
              hasVote: false,
            },
            // Other official candidates (no change, but included for completeness)
            [zooCouncil.options[2]!.definition.id]: {
              type: 'official-option',
              hasVote: false,
            },
            [zooCouncil.options[3]!.definition.id]: {
              type: 'official-option',
              hasVote: false,
            },
            // Write-ins
            'write-in-0': {
              type: 'write-in-option',
              candidateType: 'official-candidate',
              hasVote: true,
              candidateId: 'zebra',
            },
            'write-in-1': {
              type: 'write-in-option',
              candidateType: 'write-in-candidate',
              hasVote: true,
              candidateName: WRITE_IN_CANDIDATE_NAME,
            },
            'write-in-2': { type: 'write-in-option', hasVote: false },
            'write-in-3': { type: 'write-in-option', hasVote: false },
          },
        },
        makeAdjudicatedCvrContest('best-animal-mammal', {
          // Undetected Mark adjudicated as Valid (scannedVote=false → true)
          [bestAnimal.options[0]!.definition.id]: true,
          // Mark adjudicated as Invalid (scannedVote=true → false)
          [bestAnimal.options[1]!.definition.id]: false,
          [bestAnimal.options[2]!.definition.id]: false,
        }),
      ],
    }
  );

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.expectGetBallotImages({ cvrId: CVR_ID_1 }, true);
  apiMock.expectGetWriteInCandidates(
    [
      {
        id: WRITE_IN_CANDIDATE_ID,
        electionId: 'e',
        contestId: 'zoo-council-mammal',
        name: WRITE_IN_CANDIDATE_NAME,
      },
    ],
    adjData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Zoo Council');

  function findTextInContest(contestName: string, expectedText: string) {
    const item = within(screen.getByText(contestName).closest('li')!);
    item.getByText((_c, node) => node?.textContent?.trim() === expectedText);
  }

  // Zoo Council: write-in bullets
  findTextInContest('Zoo Council', 'Write-in adjudicated for Zebra');
  findTextInContest(
    'Zoo Council',
    `Write-in adjudicated for ${WRITE_IN_CANDIDATE_NAME}`
  );
  findTextInContest('Zoo Council', 'Write-in adjudicated as invalid');
  findTextInContest('Zoo Council', 'Ambiguous write-in adjudicated as invalid');

  // Zoo Council: marginal mark bullets
  findTextInContest(
    'Zoo Council',
    'Marginal mark for Zebra adjudicated as valid'
  );
  findTextInContest(
    'Zoo Council',
    'Marginal mark for Lion adjudicated as invalid'
  );

  // Best Animal: vote adjudication bullets
  findTextInContest(
    'Best Animal',
    'Undetected mark for Horse adjudicated as valid'
  );
  findTextInContest('Best Animal', 'Mark for Otter adjudicated as invalid');
  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('contest list shows pending status lines before adjudication', async () => {
  // zoo-council-mammal: one pending write-in and two marginal marks.
  const zooCouncil = makeContestAdjudicationData(
    'zoo-council-mammal',
    makeContestTag({ hasWriteIn: true, hasMarginalMark: true })
  );

  // Two marginal marks on official candidates -> "2 marginal marks to adjudicate"
  zooCouncil.options[0]!.hasMarginalMark = true;
  zooCouncil.options[1]!.hasMarginalMark = true;

  // One pending write-in -> "1 write-in to adjudicate"
  zooCouncil.options.push({
    definition: {
      id: 'write-in-0',
      contestId: 'zoo-council-mammal',
      type: 'candidate' as const,
      isWriteIn: true,
    },
    scannedVote: true,
    hasMarginalMark: false,
    writeInRecord: {
      id: 'wr-0',
      optionId: 'write-in-0',
      contestId: 'zoo-council-mammal',
      cvrId: CVR_ID_1,
      electionId: 'e',
      status: 'pending' as const,
    },
  });

  // best-animal-mammal: tagged for overvote -> "Overvote to adjudicate"
  const overvoted = makeContestAdjudicationData(
    'best-animal-mammal',
    makeContestTag({ hasOvervote: true, hasWriteIn: false })
  );

  // best-animal-fish: tagged for undervote -> "Undervote to adjudicate"
  const undervoted = makeContestAdjudicationData(
    'best-animal-fish',
    makeContestTag({ hasUndervote: true, hasWriteIn: false })
  );

  const adjData = makeBallotAdjudicationData(CVR_ID_1, [
    zooCouncil,
    overvoted,
    undervoted,
  ]);
  setupBasicMocks({ adjudicationData: adjData });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Zoo Council');
  const zooCouncilItem = getContestListItem('Zoo Council');
  zooCouncilItem.getByText('1 write-in to adjudicate');
  zooCouncilItem.getByText('2 marginal marks to adjudicate');

  const [bestAnimalMammal, bestAnimalFish] = screen
    .getAllByText('Best Animal')
    .map((el) => within(el.closest('li')!));
  bestAnimalMammal!.getByText('Overvote to adjudicate');
  bestAnimalFish!.getByText('Undervote to adjudicate');

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('contest list only shows overvote/undervote/marginal status lines present in the contest tag', async () => {
  // best-animal-mammal: 1 seat. A marked official candidate plus a marked
  // write-in is an overvote by raw count, and one option has a marginal mark,
  // but the contest is tagged only for the write-in (overvote and marginal-mark
  // adjudication disabled). Only the write-in line should show.
  const writeInOnly = makeContestAdjudicationData(
    'best-animal-mammal',
    makeContestTag({ hasWriteIn: true })
  );
  writeInOnly.options[0]!.scannedVote = true;
  writeInOnly.options[1]!.hasMarginalMark = true;
  writeInOnly.options.push({
    definition: {
      id: 'write-in-0',
      contestId: 'best-animal-mammal',
      type: 'candidate' as const,
      isWriteIn: true,
    },
    scannedVote: true,
    hasMarginalMark: false,
    writeInRecord: {
      id: 'wr-0',
      optionId: 'write-in-0',
      contestId: 'best-animal-mammal',
      cvrId: CVR_ID_1,
      electionId: 'e',
      status: 'pending' as const,
    },
  });

  const adjData = makeBallotAdjudicationData(CVR_ID_1, [writeInOnly]);
  setupBasicMocks({ adjudicationData: adjData });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Best Animal');
  const bestAnimal = getContestListItem('Best Animal');
  bestAnimal.getByText('1 write-in to adjudicate');
  expect(bestAnimal.queryByText('Overvote to adjudicate')).toBeNull();
  expect(bestAnimal.queryByText(/marginal mark/)).toBeNull();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('contest list only shows flagged contests when limiting adjudication to flagged contests', async () => {
  const adjData = makeBallotAdjudicationData(CVR_ID_1, [
    makeContestAdjudicationData(
      'zoo-council-mammal',
      makeContestTag({ hasWriteIn: true })
    ),
    makeContestAdjudicationData('best-animal-mammal'),
  ]);
  setupBasicMocks({
    adjudicationData: adjData,
    systemSettings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      limitAdminAdjudicationToFlaggedContests: true,
    },
  });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Zoo Council');
  expect(screen.queryByText('Best Animal')).toBeNull();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('all contests on a blank ballot stay listed when limiting adjudication to flagged contests', async () => {
  const adjData = makeBallotAdjudicationData(
    CVR_ID_1,
    [
      makeContestAdjudicationData('zoo-council-mammal'),
      makeContestAdjudicationData('best-animal-mammal'),
    ],
    { tag: { isBlankBallot: true, hasCrossoverVote: false } }
  );
  setupBasicMocks({
    adjudicationData: adjData,
    systemSettings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      adminAdjudicationReasons: [AdjudicationReason.BlankBallot],
      limitAdminAdjudicationToFlaggedContests: true,
    },
  });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Blank Ballot Detected');
  screen.getByText('Zoo Council');
  screen.getByText('Best Animal');

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('blank ballot without the blank ballot adjudication reason only lists tagged contests', async () => {
  const adjData = makeBallotAdjudicationData(
    CVR_ID_1,
    [
      makeContestAdjudicationData(
        'zoo-council-mammal',
        makeContestTag({ hasWriteIn: false, hasUnmarkedWriteIn: true })
      ),
      makeContestAdjudicationData('best-animal-mammal'),
    ],
    { tag: { isBlankBallot: true, hasCrossoverVote: false } }
  );
  setupBasicMocks({
    adjudicationData: adjData,
    systemSettings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      limitAdminAdjudicationToFlaggedContests: true,
    },
  });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Zoo Council');
  expect(screen.queryByText('Best Animal')).toBeNull();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('crossover voted contests stay listed when limiting adjudication to flagged contests', async () => {
  const demContest = makeContestAdjudicationData(
    'governor-democratic',
    undefined,
    combinedBallotPrimaryElection
  );
  demContest.options[0]!.scannedVote = true;
  const repContest = makeContestAdjudicationData(
    'governor-republican',
    undefined,
    combinedBallotPrimaryElection
  );
  repContest.options[0]!.scannedVote = true;
  // Partisan contest without a vote and nonpartisan contest with a vote are
  // not implicated in the crossover, so neither is listed
  const unvotedPartisanContest = makeContestAdjudicationData(
    'secretary-of-state-democratic',
    undefined,
    combinedBallotPrimaryElection
  );
  const nonpartisanContest = makeContestAdjudicationData(
    'circuit-court-judge',
    undefined,
    combinedBallotPrimaryElection
  );
  nonpartisanContest.options[0]!.scannedVote = true;
  const adjData = makeBallotAdjudicationData(
    CVR_ID_1,
    [demContest, repContest, unvotedPartisanContest, nonpartisanContest],
    { tag: { isBlankBallot: false, hasCrossoverVote: true } }
  );
  setupBasicMocks({
    adjudicationData: adjData,
    systemSettings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      limitAdminAdjudicationToFlaggedContests: true,
    },
  });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition: combinedBallotPrimaryDefinition,
    apiMock,
  });

  await screen.findByText('Crossover Voting Detected');
  expect(screen.getAllByText('Governor')).toHaveLength(2);
  expect(screen.queryByText('Secretary of State')).toBeNull();
  expect(screen.queryByText('Circuit Court Judge')).toBeNull();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('multi-station mode claims ballots on mount and releases on navigation', async () => {
  const contestData = [
    makeContestAdjudicationData(
      'zoo-council-mammal',
      makeContestTag({ hasWriteIn: true })
    ),
  ];
  const adjData1 = makeBallotAdjudicationData(CVR_ID_1, contestData);
  const adjData2 = makeBallotAdjudicationData(CVR_ID_2, contestData);

  // Wrapper-level queries
  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1, CVR_ID_2]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);

  // Data loader queries for ballot 1
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData1);
  apiMock.expectGetBallotImages({ cvrId: CVR_ID_1 }, true);
  apiMock.expectGetWriteInCandidates(
    [],
    contestData.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();

  // Initial mount claims CVR_ID_1

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Ballot 1 of 2');

  // Navigate to next — releases CVR_ID_1, claims CVR_ID_2
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_1 });
  apiMock.expectClaimAndLoadBallot({ cvrId: CVR_ID_2 }, adjData2);
  apiMock.expectGetBallotImages({ cvrId: CVR_ID_2 }, true);

  await userEvent.click(screen.getByRole('button', { name: /Skip/ }));
  await screen.findByText('Ballot 2 of 2');
  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_2 })
    .resolves();
});

test('Skip onto a ballot claimed by another machine shows read-only overlay and the claimed ballot ID', async () => {
  // Use distinct 4-char prefixes so the "Ballot ID: XXXX" header can be
  // distinguished between the two ballots.
  const FIRST_CVR_ID = 'aaaa-first';
  const CLAIMED_CVR_ID = 'bbbb-claimed';
  const contestData = [
    makeContestAdjudicationData(
      'zoo-council-mammal',
      makeContestTag({ hasWriteIn: true })
    ),
  ];
  const adjData1 = makeBallotAdjudicationData(FIRST_CVR_ID, contestData);

  // CLAIMED_CVR_ID is claimed by another machine; queue is [first, claimed].
  apiMock.expectGetBallotAdjudicationQueue([FIRST_CVR_ID, CLAIMED_CVR_ID]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(FIRST_CVR_ID);
  apiMock.expectGetWriteInCandidates(
    [],
    contestData.map((c) => c.contestId)
  );
  // After Skip lands on the claim-failed placeholder (empty contests),
  // the data loader re-queries with an empty contestIds list.
  apiMock.expectGetWriteInCandidates([], []);
  apiMock.expectGetSystemSettings();

  // Initial mount on FIRST_CVR_ID.
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: FIRST_CVR_ID }, adjData1);
  apiMock.expectGetBallotImages({ cvrId: FIRST_CVR_ID }, true);

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Ballot 1 of 2');
  await screen.findByText('Ballot ID: aaaa');

  // Skip from FIRST_CVR_ID advances by one position to CLAIMED_CVR_ID which
  // is held by another machine — the wrapper surfaces a `claim-failed` error so
  // the screen renders the "claimed by another machine" overlay. The header
  // should still update to the claimed ballot's ID even though we never
  // loaded its adjudication data.
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: FIRST_CVR_ID });
  apiMock.apiClient.claimAndLoadBallot
    .expectCallWith({ cvrId: CLAIMED_CVR_ID })
    .resolves(err({ type: 'claim-failed' }));
  apiMock.expectGetBallotImages({ cvrId: CLAIMED_CVR_ID }, true);

  await userEvent.click(screen.getByRole('button', { name: /Skip/ }));
  await screen.findByText('Ballot 2 of 2');
  await screen.findByText(
    'This ballot is currently being adjudicated by another machine.'
  );
  await screen.findByText('Ballot ID: bbbb');

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: FIRST_CVR_ID })
    .resolves();
});

test('write-in candidates added by another station appear while adjudicating', async () => {
  const contestId = 'zoo-council-mammal';
  const contest = makeContestAdjudicationData(
    contestId,
    makeContestTag({ hasWriteIn: true })
  );
  addPendingWriteIns(contest, 1, [0]);
  const adjData = makeBallotAdjudicationData(CVR_ID_1, [contest]);

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.expectGetBallotImages({ cvrId: CVR_ID_1 }, true);
  apiMock.expectGetWriteInCandidates([], [contestId]);
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Zoo Council');
  await userEvent.click(screen.getByText('Zoo Council'));
  await screen.findByText(/Votes cast:/);

  // Open the write-in combobox — no write-in candidates exist yet
  const combobox = screen.getByRole('combobox');
  fireEvent.keyDown(combobox, { key: 'ArrowDown' });
  expect(screen.queryByText('Mickey Mouse')).toBeNull();

  // Another station adds a write-in candidate — the polled candidates query
  // picks it up and the option appears with no local action
  apiMock.apiClient.getWriteInCandidates.reset();
  apiMock.expectGetWriteInCandidates(
    [{ id: 'wic-1', name: 'Mickey Mouse', electionId: 'e', contestId }],
    [contestId]
  );

  await screen.findByText('Mickey Mouse', undefined, { timeout: 3000 });
  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('navigating to the next ballot never shows the previous ballot data', async () => {
  // Distinct 4-char id prefixes so the "Ballot ID:" header is
  // distinguishable, and disjoint contests so any leakage is visible.
  const FIRST_CVR_ID = 'aaaa-first';
  const SECOND_CVR_ID = 'bbbb-second';
  const adjData1 = makeBallotAdjudicationData(FIRST_CVR_ID, [
    makeContestAdjudicationData(
      'zoo-council-mammal',
      makeContestTag({ hasWriteIn: true })
    ),
  ]);
  const adjData2 = makeBallotAdjudicationData(SECOND_CVR_ID, [
    makeContestAdjudicationData(
      'best-animal-mammal',
      makeContestTag({ hasWriteIn: true })
    ),
  ]);

  apiMock.expectGetBallotAdjudicationQueue([FIRST_CVR_ID, SECOND_CVR_ID]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(FIRST_CVR_ID);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: FIRST_CVR_ID }, adjData1);
  apiMock.expectGetBallotImages({ cvrId: FIRST_CVR_ID }, true);
  apiMock.expectGetWriteInCandidates([], ['zoo-council-mammal']);
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Ballot 1 of 2');
  await screen.findByText('Ballot ID: aaaa');
  screen.getByText('Zoo Council');

  // Navigate to the second ballot — every piece of the first ballot's data
  // must be replaced, not served from a stale cache
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: FIRST_CVR_ID });
  apiMock.expectClaimAndLoadBallot({ cvrId: SECOND_CVR_ID }, adjData2);
  apiMock.expectGetBallotImages({ cvrId: SECOND_CVR_ID }, true);
  apiMock.expectGetWriteInCandidates([], ['best-animal-mammal']);

  await userEvent.click(screen.getByRole('button', { name: /Skip/ }));
  await screen.findByText('Ballot 2 of 2');
  await screen.findByText('Ballot ID: bbbb');
  await screen.findByText('Best Animal');
  expect(screen.queryByText('Zoo Council')).toBeNull();
  expect(screen.queryByText('Ballot ID: aaaa')).toBeNull();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: SECOND_CVR_ID })
    .resolves();
});

test('accept advances past a ballot claimed by another station', async () => {
  const CVR_ID_3 = 'cvr-id-3';
  // Ballots 1 and 3 are already resolved; ballot 2 exists in the queue but
  // is claimed by another station, so accept must land on ballot 3.
  const votedOptionId = assertDefined(
    makeContestAdjudicationData('zoo-council-mammal').options[0]
  ).definition.id;
  function makeResolvedData(cvrId: string) {
    const contest = makeContestAdjudicationData('zoo-council-mammal');
    return makeBallotAdjudicationData(cvrId, [contest], {
      isResolved: true,
      adjudicatedContests: [
        makeAdjudicatedCvrContest('zoo-council-mammal', {
          [votedOptionId]: true,
        }),
      ],
    });
  }
  const adjData1 = makeResolvedData(CVR_ID_1);
  const adjData3 = makeResolvedData(CVR_ID_3);

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1, CVR_ID_2, CVR_ID_3]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData1);
  apiMock.expectGetBallotImages({ cvrId: CVR_ID_1 }, true);
  apiMock.expectGetWriteInCandidates([], ['zoo-council-mammal']);
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Ballot 1 of 3');

  // Accept ballot 1. The backend reports the next unclaimed ballot after
  // ballot 1 is ballot 3 (another station claimed ballot 2 in the meantime),
  // so the screen must land there rather than assuming the queue order.
  apiMock.expectReleaseBallotAdjudicationClaim({ cvrId: CVR_ID_1 });
  apiMock.expectAdjudicateCvr({
    cvrId: CVR_ID_1,
    contests: [
      makeAdjudicatedCvrContest('zoo-council-mammal', {
        [votedOptionId]: true,
      }),
    ],
  });
  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1, CVR_ID_2, CVR_ID_3]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_3, CVR_ID_1);
  apiMock.expectClaimAndLoadBallot({ cvrId: CVR_ID_3 }, adjData3);
  apiMock.expectGetBallotImages({ cvrId: CVR_ID_3 }, true);

  await userEvent.click(screen.getByRole('button', { name: /Accept/ }));
  await screen.findByText('Ballot 3 of 3');

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_3 })
    .resolves();
});

test('shows an error with exit when the claim+load fails', async () => {
  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  // The claim+load fails with a non-"claim-failed" error (e.g. the host backend
  // errored), so there's no ballot data and no claimed-by-another overlay.
  apiMock.apiClient.claimAndLoadBallot
    .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves(err({ type: 'host-disconnect' }));
  apiMock.expectGetBallotImages({ cvrId: CVR_ID_1 }, true);
  apiMock.expectGetSystemSettings();

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });

  await screen.findByText('Unable to load ballot. Please try again.');
  screen.getByRole('button', { name: 'Exit' });
});

test('crossover voting detected during scanning', async () => {
  // Democratic + Republican governor contests both have crossover votes. Add a
  // voted nonpartisan candidate contest, a voted ballot measure, and an unvoted
  // partisan contest — none of which should show a crossover indicator.
  const demContest = makeContestAdjudicationData(
    'governor-democratic',
    undefined,
    combinedBallotPrimaryElection
  );
  demContest.options[0]!.scannedVote = true; // alice-jones
  const repContest = makeContestAdjudicationData(
    'governor-republican',
    undefined,
    combinedBallotPrimaryElection
  );
  repContest.options[0]!.scannedVote = true; // dave-wilson
  const nonpartisanContest = makeContestAdjudicationData(
    'circuit-court-judge',
    undefined,
    combinedBallotPrimaryElection
  );
  nonpartisanContest.options[0]!.scannedVote = true; // margaret-chen
  const ballotMeasure = makeContestAdjudicationData(
    'ballot-measure-1',
    undefined,
    combinedBallotPrimaryElection
  );
  ballotMeasure.options[0]!.scannedVote = true; // yes
  const unvotedPartisanContest = makeContestAdjudicationData(
    'governor-libertarian',
    undefined,
    combinedBallotPrimaryElection
  );
  const data = makeBallotAdjudicationData(
    CVR_ID_1,
    [
      demContest,
      repContest,
      nonpartisanContest,
      ballotMeasure,
      unvotedPartisanContest,
    ],
    { tag: { isBlankBallot: false, hasCrossoverVote: true } }
  );
  setupBasicMocks({ adjudicationData: data });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition: combinedBallotPrimaryDefinition,
    apiMock,
  });

  await screen.findByText('Crossover Voting Detected');
  screen.getByText(
    'Votes detected for multiple parties. Votes in partisan contests will not be counted.'
  );

  getContestListItem(/Democratic Party/).getByText('Crossover vote detected');
  getContestListItem(/Republican Party/).getByText('Crossover vote detected');
  expect(
    getContestListItem(/Libertarian Party/).queryByText(
      'Crossover vote detected'
    )
  ).toBeNull();
  expect(
    getContestListItem('Circuit Court Judge').queryByText(
      'Crossover vote detected'
    )
  ).toBeNull();
  expect(
    getContestListItem('County Road Millage Renewal').queryByText(
      'Crossover vote detected'
    )
  ).toBeNull();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test("crossover voting resolved when one party's vote is removed via adjudication", async () => {
  // Democratic + Republican governor contests both have crossover votes. Then
  // the republican contest's only effective vote (dave-wilson) is adjudicated
  // away to resolve the crossover vote.
  const demContest = makeContestAdjudicationData(
    'governor-democratic',
    undefined,
    combinedBallotPrimaryElection
  );
  demContest.options[0]!.scannedVote = true; // alice-jones
  const repContest = makeContestAdjudicationData(
    'governor-republican',
    undefined,
    combinedBallotPrimaryElection
  );
  repContest.options[0]!.scannedVote = true; // dave-wilson
  const data = makeBallotAdjudicationData(CVR_ID_1, [demContest, repContest], {
    tag: { isBlankBallot: false, hasCrossoverVote: true },
    adjudicatedContests: [
      makeAdjudicatedCvrContest('governor-republican', {
        'dave-wilson': false,
      }),
    ],
  });
  setupBasicMocks({ adjudicationData: data });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition: combinedBallotPrimaryDefinition,
    apiMock,
  });

  await screen.findByText('Crossover Voting Resolved');
  screen.getByText('Ballot no longer has votes for multiple parties.');
  getContestListItem(/Democratic Party/).getByText('Crossover vote resolved');
  getContestListItem(/Republican Party/).getByText('Crossover vote resolved');
  expect(screen.queryByText('Crossover vote detected')).toBeNull();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('crossover voting confirmed when ballot is resolved without modifying the votes', async () => {
  // Democratic + Republican governor contests both have crossover votes. Then
  // the user marks the ballot resolved without changing the votes.
  const demContest = makeContestAdjudicationData(
    'governor-democratic',
    undefined,
    combinedBallotPrimaryElection
  );
  demContest.options[0]!.scannedVote = true; // alice-jones
  const repContest = makeContestAdjudicationData(
    'governor-republican',
    undefined,
    combinedBallotPrimaryElection
  );
  repContest.options[0]!.scannedVote = true; // dave-wilson
  const data = makeBallotAdjudicationData(CVR_ID_1, [demContest, repContest], {
    tag: { isBlankBallot: false, hasCrossoverVote: true },
    isResolved: true,
  });
  setupBasicMocks({ adjudicationData: data });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition: combinedBallotPrimaryDefinition,
    apiMock,
  });

  await screen.findByText('Crossover Voting Confirmed');
  screen.getByText('Votes in partisan contests will not be counted.');
  getContestListItem(/Democratic Party/).getByText('Crossover vote confirmed');
  getContestListItem(/Republican Party/).getByText('Crossover vote confirmed');

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('crossover vote created indicator when adjudication introduces a crossover vote', async () => {
  // Scanned as a single-party (Democratic) ballot - not flagged crossover - but
  // a Republican vote is adjudicated in, creating a crossover after the fact.
  const demContest = makeContestAdjudicationData(
    'governor-democratic',
    undefined,
    combinedBallotPrimaryElection
  );
  demContest.options[0]!.scannedVote = true; // alice-jones
  const repContest = makeContestAdjudicationData(
    'governor-republican',
    undefined,
    combinedBallotPrimaryElection
  ); // no scanned vote
  const data = makeBallotAdjudicationData(CVR_ID_1, [demContest, repContest], {
    tag: { isBlankBallot: false, hasCrossoverVote: false },
    adjudicatedContests: [
      makeAdjudicatedCvrContest('governor-republican', { 'dave-wilson': true }),
    ],
  });
  setupBasicMocks({ adjudicationData: data });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition: combinedBallotPrimaryDefinition,
    apiMock,
  });

  await screen.findAllByText('Crossover vote created');
  getContestListItem(/Democratic Party/).getByText('Crossover vote created');
  getContestListItem(/Republican Party/).getByText('Crossover vote created');
  // The ballot was not scanned as crossover, so the ballot-level crossover
  // callout never renders.
  expect(screen.queryByText(/Crossover Voting/)).toBeNull();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('crossover voting created indicator persists when the ballot is resolved', async () => {
  // Same as above, but the user has marked the ballot resolved.
  const demContest = makeContestAdjudicationData(
    'governor-democratic',
    undefined,
    combinedBallotPrimaryElection
  );
  demContest.options[0]!.scannedVote = true; // alice-jones
  const repContest = makeContestAdjudicationData(
    'governor-republican',
    undefined,
    combinedBallotPrimaryElection
  ); // no scanned vote
  const data = makeBallotAdjudicationData(CVR_ID_1, [demContest, repContest], {
    tag: { isBlankBallot: false, hasCrossoverVote: false },
    isResolved: true,
    adjudicatedContests: [
      makeAdjudicatedCvrContest('governor-republican', { 'dave-wilson': true }),
    ],
  });
  setupBasicMocks({ adjudicationData: data });

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition: combinedBallotPrimaryDefinition,
    apiMock,
  });

  await screen.findAllByText('Crossover vote created');
  getContestListItem(/Democratic Party/).getByText('Crossover vote created');
  getContestListItem(/Republican Party/).getByText('Crossover vote created');
  expect(screen.queryByText(/Crossover Voting/)).toBeNull();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('straight party derived votes update when the straight party contest is adjudicated', async () => {
  const straightPartyContest = makeContestAdjudicationData(
    'straight-party-ticket',
    makeContestTag({ hasWriteIn: false }),
    straightPartyElection
  );
  // Set up a scanned straight party vote for the Federalist Party
  assertDefined(
    straightPartyContest.options.find((o) => o.definition.id === '0')
  ).scannedVote = true;
  const presidentContest = makeContestAdjudicationData(
    'president',
    makeContestTag({ hasWriteIn: false }),
    straightPartyElection
  );
  const adjData = makeBallotAdjudicationData(CVR_ID_1, [
    straightPartyContest,
    presidentContest,
  ]);

  const ballotCoordinates = { x: 0, y: 0, width: 1000, height: 1000 } as const;
  const ballotImages: BallotImages = {
    cvrId: CVR_ID_1,
    front: {
      type: 'hmpb',
      imageUrl: `mock-front-image-${CVR_ID_1}`,
      ballotCoordinates,
      layout: makeHmpbPageLayout(['straight-party-ticket', 'president']),
    },
    back: {
      type: 'hmpb',
      imageUrl: `mock-back-image-${CVR_ID_1}`,
      ballotCoordinates,
      layout: makeHmpbPageLayout([]),
    },
  };

  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectGetWriteInCandidates(
    [],
    adjData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.apiClient.getBallotImages
    .expectRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves(ballotImages);

  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition: straightPartyElectionDefinition,
    apiMock,
  });

  await screen.findByText(/Ballot ID:/);

  // Federalist candidate in President should show as a derived vote
  await userEvent.click(screen.getByText('President and Vice-President'));
  expect(
    await screen.findByRole('checkbox', { name: /Barchi/i })
  ).toHaveTextContent('Federalist Party - Straight party vote');
  expect(screen.getByRole('checkbox', { name: /Barchi/i })).toBeChecked();
  expect(
    screen.getByRole('checkbox', { name: /Cramer/i })
  ).not.toHaveTextContent('Straight party vote');
  expect(screen.getByRole('checkbox', { name: /Cramer/i })).not.toBeChecked();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  // Adjudicate the straight party contest from Federalist to People's Party
  await userEvent.click(await screen.findByText('Straight Party'));
  await userEvent.click(
    await screen.findByRole('checkbox', { name: /Federalist/i })
  );
  await userEvent.click(screen.getByRole('checkbox', { name: /People/i }));
  await userEvent.click(screen.getByRole('button', { name: /Confirm/ }));

  // The derived vote has updated to the People's Party candidate
  await userEvent.click(
    await screen.findByText('President and Vice-President')
  );
  expect(
    await screen.findByRole('checkbox', { name: /Cramer/i })
  ).toHaveTextContent('Straight party vote');
  expect(screen.getByRole('checkbox', { name: /Cramer/i })).toBeChecked();
  expect(
    screen.getByRole('checkbox', { name: /Barchi/i })
  ).not.toHaveTextContent('Straight party vote');
  expect(screen.getByRole('checkbox', { name: /Barchi/i })).not.toBeChecked();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('write-in names newly added in other contests on the ballot are offered as options', async () => {
  const mammalCouncil = makeContestAdjudicationData(
    'zoo-council-mammal',
    makeContestTag({ hasWriteIn: true })
  );
  addPendingWriteIns(mammalCouncil, 1, [0]);
  const fishCouncil = makeContestAdjudicationData(
    'aquarium-council-fish',
    makeContestTag({ hasWriteIn: true })
  );
  addPendingWriteIns(fishCouncil, 1, [0]);
  setupBasicMocks({
    adjudicationData: makeBallotAdjudicationData(CVR_ID_1, [
      mammalCouncil,
      fishCouncil,
    ]),
  });
  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });
  await screen.findByText(/Ballot ID/);

  await userEvent.click(screen.getAllByText('Zoo Council')[0]!);
  await screen.findByText(/Votes cast:/);
  await userEvent.type(screen.getByRole('combobox'), 'Me! Joe Schmo');
  await userEvent.keyboard('{Enter}');
  await userEvent.click(screen.getByRole('button', { name: /Confirm/ }));
  await screen.findByText(/Ballot ID/);

  await userEvent.click(screen.getAllByText('Zoo Council')[1]!);
  await screen.findByText(/Votes cast:/);
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
  await userEvent.click(await screen.findByText('Me! Joe Schmo'));
  expect(screen.getByRole('button', { name: /Confirm/ })).toBeEnabled();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});

test('existing write-in candidates and official candidates picked in other contests on the ballot are not offered as newly added names', async () => {
  const mammalCouncil = makeContestAdjudicationData(
    'zoo-council-mammal',
    makeContestTag({ hasWriteIn: true })
  );
  addPendingWriteIns(mammalCouncil, 1, [0]);
  const adjData = makeBallotAdjudicationData(CVR_ID_1, [mammalCouncil], {
    adjudicatedContests: [
      {
        contestId: 'aquarium-council-fish',
        adjudicatedContestOptionById: {
          'write-in-0': {
            type: 'write-in-option',
            candidateType: 'write-in-candidate',
            hasVote: true,
            candidateName: 'John Doe',
          },
          'write-in-1': {
            type: 'write-in-option',
            candidateType: 'official-candidate',
            hasVote: true,
            candidateId: 'pufferfish',
          },
        },
      },
    ],
  });
  apiMock.expectGetBallotAdjudicationQueue([CVR_ID_1]);
  apiMock.expectGetNextCvrIdForBallotAdjudication(CVR_ID_1);
  apiMock.expectInitialClaimAndLoadBallot({ cvrId: CVR_ID_1 }, adjData);
  apiMock.expectGetBallotImages({ cvrId: CVR_ID_1 }, true);
  apiMock.expectGetWriteInCandidates(
    [
      {
        id: 'wic-1',
        name: 'John Doe',
        electionId: 'e',
        contestId: 'aquarium-council-fish',
      },
    ],
    adjData.contests.map((c) => c.contestId)
  );
  apiMock.expectGetSystemSettings();
  renderInAppContext(<BallotAdjudicationScreenWrapper />, {
    electionDefinition,
    apiMock,
  });
  await screen.findByText(/Ballot ID/);

  await userEvent.click(screen.getByText('Zoo Council'));
  await screen.findByText(/Votes cast:/);
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
  await screen.findByRole('option', { name: 'Elephant' });
  expect(screen.queryByText('John Doe')).toBeNull();
  expect(screen.queryByText('Pufferfish')).toBeNull();

  apiMock.apiClient.releaseBallotAdjudicationClaim
    .expectOptionalRepeatedCallsWith({ cvrId: CVR_ID_1 })
    .resolves();
});
