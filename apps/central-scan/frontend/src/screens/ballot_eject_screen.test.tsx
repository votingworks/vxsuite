import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { deferred } from '@votingworks/basics';
import {
  AdjudicationReason,
  type BallotPageMetadata,
  BallotType,
  DEFAULT_SYSTEM_SETTINGS,
  formatBallotHash,
  type SheetInterpretation,
  type SheetOf,
} from '@votingworks/types';
import { userEvent } from '@testing-library/user-event';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import { HIGHLIGHT_WARNING_BACKGROUND } from '@votingworks/ui';
import { screen } from '../../test/react_testing_library.tsx';
import {
  renderInAppContext,
  wrapInAppContext,
} from '../../test/render_in_app_context.tsx';
import { BallotEjectScreen } from './ballot_eject_screen.tsx';
import { createApiMock, type ApiMock } from '../../test/api.tsx';

let apiMock: ApiMock;

const SHEET_ID = 'sheet-id';

type SheetForReview = Awaited<
  ReturnType<(typeof apiMock.apiClient)['getSheetForReview']>
>;

function buildHmpMetadataWithPage(pageNumber: number): BallotPageMetadata {
  return {
    ballotStyleId: '1',
    precinctId: '1',
    ballotType: BallotType.Precinct,
    ballotHash: 'abcde',
    isTestMode: false,
    pageNumber,
  };
}

function buildSheetForReview(
  sheetInterpretation: SheetInterpretation,
  contestIdsBySide: SheetOf<readonly string[]> = [[], []]
): SheetForReview {
  function buildImage(pageNumber: number, contestIds: readonly string[]) {
    return {
      imageUrl: `mock-${pageNumber === 1 ? 'front' : 'back'}-image`,
      ballotBounds: { x: 0, y: 0, width: 1700, height: 2200 },
      layout: {
        contests: contestIds.map((contestId, i) => {
          const y = 200 + i * 400;
          return {
            contestId,
            bounds: { x: 100, y, width: 500, height: 300 },
            corners: [
              { x: 100, y },
              { x: 600, y },
              { x: 100, y: y + 300 },
              { x: 600, y: y + 300 },
            ] as const,
            options: [],
          };
        }),
        metadata: buildHmpMetadataWithPage(pageNumber),
        pageSize: { width: 1700, height: 2200 },
      },
    };
  }
  const [frontContestIds, backContestIds] = contestIdsBySide;
  return {
    sheetInterpretation,
    images: [
      buildImage(1, frontContestIds),
      buildImage(2, backContestIds),
    ] as const,
  };
}

beforeEach(() => {
  apiMock = createApiMock();
  apiMock.expectGetSystemSettings();
});

afterEach(() => {
  apiMock.assertComplete();
});

test('says the sheet is unreadable if it is', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview({
      type: 'InvalidSheet',
      reason: { type: 'unknown' },
    })
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Unreadable');
  screen.getByText(
    'Remove this sheet and rescan it to try again. If it is still unreadable, set it aside for duplication.'
  );
  expect(screen.getByRole('button').textContent).toEqual(
    'Confirm Sheet Removed'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));
});

test('shows the imprinted ID when the sheet has one', async () => {
  apiMock.expectGetSheetForReview(SHEET_ID, {
    ...buildSheetForReview({
      type: 'InvalidSheet',
      reason: { type: 'unknown' },
    }),
    ballotAuditId: 'batch-1_0_0001',
  });

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    { apiMock }
  );

  await screen.findByText('Imprinted ID');
  screen.getByText('batch-1_0_0001');
});

test('says the ballot sheet is overvoted if it is', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview({
      type: 'NeedsReviewSheet',
      reasons: [
        {
          type: AdjudicationReason.Overvote,
          contestId: '1',
          optionIds: ['1', '2'],
          expected: 1,
        },
      ],
    })
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Overvote');
  screen.getByText(
    'If tabulated, votes in overvoted contests will not be counted.'
  );
  screen.getByText(
    'Remove this sheet for manual adjudication, or tabulate it as is.'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));

  apiMock.expectAcceptSheet();
  await userEvent.click(screen.getByText('Tabulate Sheet'));
});

test('renders both ballot images with highlights on overvoted contests', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview(
      {
        type: 'NeedsReviewSheet',
        reasons: [
          {
            type: AdjudicationReason.Overvote,
            contestId: 'contest-1',
            optionIds: ['1', '2'],
            expected: 1,
          },
        ],
      },
      [['contest-1', 'contest-2'], []]
    )
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Overvote');

  // Both ballot images are rendered
  const ballotImages = screen.getAllByRole('img', { name: /ballot/i });
  expect(ballotImages).toHaveLength(2);
  expect(ballotImages[0]!.style.backgroundImage).toContain('mock-front-image');
  expect(ballotImages[1]!.style.backgroundImage).toContain('mock-back-image');

  // Front image has a single highlight overlay for the overvoted contest only
  const frontHighlights = ballotImages[0]!.querySelectorAll('div');
  expect(frontHighlights).toHaveLength(1);
  expect(frontHighlights[0]).toHaveStyle({
    backgroundColor: HIGHLIGHT_WARNING_BACKGROUND,
  });

  // Back image has no highlights
  expect(ballotImages[1]!.querySelector('div')).not.toBeInTheDocument();

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));
});

test('says the ballot sheet is undervoted if it is', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview(
      {
        type: 'NeedsReviewSheet',
        reasons: [
          {
            type: AdjudicationReason.Undervote,
            contestId: '1',
            optionIds: [],
            expected: 1,
          },
        ],
      },
      [['1'], []]
    )
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Undervote');
  screen.getByText(
    'If tabulated, all votes marked in undervoted contests will be counted.'
  );
  screen.getByText(
    'Remove this sheet for manual adjudication, or tabulate it as is.'
  );

  // Undervoted contest is highlighted on the front image
  const ballotImages = screen.getAllByRole('img', { name: /ballot/i });
  expect(ballotImages[0]!.querySelectorAll('div')).toHaveLength(1);

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));

  apiMock.expectAcceptSheet();
  await userEvent.click(screen.getByText('Tabulate Sheet'));
});

test('says the ballot sheet is blank if it is', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview(
      {
        type: 'NeedsReviewSheet',
        reasons: [
          {
            type: AdjudicationReason.Undervote,
            contestId: '1',
            expected: 1,
            optionIds: [],
          },
          { type: AdjudicationReason.BlankBallot },
        ],
      },
      [['1'], []]
    )
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Blank Ballot');
  screen.getByText(
    'No marks were detected. If tabulated, no votes will be counted from this sheet.'
  );
  screen.getByText(
    'Remove this sheet for manual adjudication, or tabulate it as is.'
  );

  // No highlights on a blank ballot — even though the layout has the
  // undervoted contest, the Blank Ballot case suppresses highlighting.
  const ballotImages = screen.getAllByRole('img', { name: /ballot/i });
  expect(ballotImages[0]!.querySelector('div')).not.toBeInTheDocument();

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));

  apiMock.expectAcceptSheet();
  await userEvent.click(screen.getByText('Tabulate Sheet'));
});

test('says the ballot sheet has a marginal mark if it does', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview(
      {
        type: 'NeedsReviewSheet',
        reasons: [
          {
            type: AdjudicationReason.MarginalMark,
            contestId: '1',
            optionId: 'a',
          },
          {
            type: AdjudicationReason.MarginalMark,
            contestId: '2',
            optionId: 'b',
          },
        ],
      },
      [['1', '3'], ['2']]
    )
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Marginal Mark');
  screen.getByText(
    'If tabulated, marginal marks will not be counted as votes.'
  );
  screen.getByText(
    'Remove this sheet for manual adjudication, or tabulate it as is.'
  );

  const ballotImages = screen.getAllByRole('img', { name: /ballot/i });
  expect(ballotImages[0]!.querySelectorAll('div')).toHaveLength(1);
  expect(ballotImages[1]!.querySelectorAll('div')).toHaveLength(1);

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));

  apiMock.expectAcceptSheet();
  await userEvent.click(screen.getByText('Tabulate Sheet'));
});

test('reports an undervote ahead of a marginal mark', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview(
      {
        type: 'NeedsReviewSheet',
        reasons: [
          {
            type: AdjudicationReason.MarginalMark,
            contestId: '1',
            optionId: 'a',
          },
          {
            type: AdjudicationReason.Undervote,
            contestId: '1',
            optionIds: [],
            expected: 1,
          },
        ],
      },
      [['1'], []]
    )
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Undervote');
  expect(screen.queryByText('Marginal Mark')).not.toBeInTheDocument();

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));
});

test('says the ballot sheet has crossover voting if it does', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview({
      type: 'NeedsReviewSheet',
      reasons: [{ type: AdjudicationReason.CrossoverVoting }],
    })
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Crossover Voting');
  screen.getByText(
    'Votes were detected in contests for more than one party. If tabulated, those votes will not be counted.'
  );
  screen.getByText(
    'Remove this sheet for manual adjudication, or tabulate it as is.'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));

  apiMock.expectAcceptSheet();
  await userEvent.click(screen.getByText('Tabulate Sheet'));
});

test('calls out official ballot sheets in test mode', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview({
      type: 'InvalidSheet',
      reason: { type: 'invalid_test_mode' },
    })
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Official Ballot');
  screen.getByText('The scanner is in test ballot mode. Remove this sheet.');
  expect(screen.getByRole('button').textContent).toEqual(
    'Confirm Sheet Removed'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));
});

test('calls out test ballot sheets in live mode', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview({
      type: 'InvalidSheet',
      reason: { type: 'invalid_test_mode' },
    })
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode={false}
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    { apiMock }
  );

  await screen.findByText('Test Ballot');
  screen.getByText(
    'The scanner is in official ballot mode. Remove this sheet.'
  );
  expect(screen.getByRole('button').textContent).toEqual(
    'Confirm Sheet Removed'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));
});

test('shows invalid election screen when appropriate', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview({
      type: 'InvalidSheet',
      reason: {
        type: 'invalid_ballot_hash',
        actualBallotHash: 'this-is-a-hash-hooray',
      },
    })
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode={false}
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    { apiMock }
  );

  await screen.findByText('Wrong Election');
  screen.getByText('This sheet is from a different election. Remove it.');
  screen.getByText('Ballot Election ID');
  screen.getByText('this-is');
  screen.getByText('Scanner Election ID');
  screen.getByText(
    formatBallotHash(readElectionGeneralDefinition().ballotHash)
  );

  expect(screen.queryAllByText('Tabulate Sheet').length).toEqual(0);

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));
});

test('does not allow tabulating the overvote if disallowCastingOvervotes is set', async () => {
  apiMock.apiClient.getSystemSettings.reset();

  apiMock.expectGetSystemSettings({
    ...DEFAULT_SYSTEM_SETTINGS,
    disallowCastingOvervotes: true,
  });
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview({
      type: 'NeedsReviewSheet',
      reasons: [
        {
          type: AdjudicationReason.Overvote,
          contestId: '1',
          optionIds: ['1', '2'],
          expected: 1,
        },
      ],
    })
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Overvote');
  screen.getByText(
    'Overvotes cannot be tabulated in this election. Remove this sheet.'
  );

  expect(screen.queryByText('Tabulate Sheet')).not.toBeInTheDocument();

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));
});

test('says the scanner needs cleaning if a streak is detected', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview({
      type: 'InvalidSheet',
      reason: { type: 'vertical_streaks_detected' },
    })
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Streak Detected');
  screen.getByText('Remove this sheet and clean the scanner, then rescan it.');
  expect(screen.getByRole('button').textContent).toEqual(
    'Confirm Sheet Removed'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));
});

test('falls through to "Unreadable" for an UnreadablePage with an unrecognized reason', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview({
      type: 'InvalidSheet',
      reason: { type: 'unreadable' },
    })
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Unreadable');
  screen.getByText(
    'Remove this sheet and rescan it to try again. If it is still unreadable, set it aside for duplication.'
  );
  expect(screen.getByRole('button').textContent).toEqual(
    'Confirm Sheet Removed'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));
});

test('ballot with invalid scale', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview({
      type: 'InvalidSheet',
      reason: { type: 'invalid_scale' },
    })
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Invalid Scale');
  screen.getByText(
    'This sheet was not printed at full scale. Remove it and set it aside for duplication.'
  );
  expect(screen.getByRole('button').textContent).toEqual(
    'Confirm Sheet Removed'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));
});

test('ballot from a precinct not in the selected polling place', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview({
      type: 'InvalidSheet',
      reason: { type: 'invalid_precinct' },
    })
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Wrong Precinct');
  screen.getByText(
    "This sheet's precinct is not in this scanner's polling place. Remove it."
  );
  expect(screen.queryAllByText('Tabulate Sheet').length).toEqual(0);

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Sheet Removed'));
});

test('disables the buttons while a sheet action is in progress', async () => {
  apiMock.expectGetSheetForReview(
    SHEET_ID,
    buildSheetForReview({
      type: 'NeedsReviewSheet',
      reasons: [{ type: AdjudicationReason.BlankBallot }],
    })
  );

  renderInAppContext(
    <BallotEjectScreen
      isTestMode
      sheetId={SHEET_ID}
      sheetsAboveCount={0}
      reviewSheetCount={1}
      isScanningRemainingSheets={false}
      doubleFed={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Blank Ballot');
  const rejectButton = screen.getButton('Confirm Sheet Removed');
  const acceptButton = screen.getButton('Tabulate Sheet');
  expect(rejectButton).toBeEnabled();
  expect(acceptButton).toBeEnabled();

  const rejectSheetResult = deferred<void>();
  apiMock.apiClient.rejectSheet
    .expectCallWith()
    .returns(rejectSheetResult.promise);
  await userEvent.click(rejectButton);
  await vi.waitFor(() => {
    expect(rejectButton).toBeDisabled();
  });
  expect(acceptButton).toBeDisabled();

  rejectSheetResult.resolve();
  await vi.waitFor(() => {
    expect(rejectButton).toBeEnabled();
  });
  expect(acceptButton).toBeEnabled();
});

function renderQueuedReview({
  sheetId = SHEET_ID,
  sheetsAboveCount = 0,
  reviewSheetCount = 1,
  isScanningRemainingSheets = false,
  doubleFed = false,
}: {
  sheetId?: string;
  sheetsAboveCount?: number;
  reviewSheetCount?: number;
  isScanningRemainingSheets?: boolean;
  doubleFed?: boolean;
}): JSX.Element {
  return (
    <BallotEjectScreen
      isTestMode
      sheetId={sheetId}
      sheetsAboveCount={sheetsAboveCount}
      reviewSheetCount={reviewSheetCount}
      isScanningRemainingSheets={isScanningRemainingSheets}
      doubleFed={doubleFed}
    />
  );
}

function queryLocation(location: string): HTMLElement | null {
  return screen.queryByText((_, element) => element?.textContent === location);
}

const BLANK_BALLOT_SHEET = buildSheetForReview({
  type: 'NeedsReviewSheet',
  reasons: [{ type: AdjudicationReason.BlankBallot }],
});

test.each([
  [2, 1, '1 more sheet to review', 'under the top sheet'],
  [4, 3, '3 more sheets to review', 'under the top 3 sheets'],
])(
  'says how many sheets remain to review and where this one is (%d)',
  async (reviewSheetCount, sheetsAboveCount, remaining, location) => {
    apiMock.expectGetSheetForReview(SHEET_ID, BLANK_BALLOT_SHEET);
    renderInAppContext(
      renderQueuedReview({ reviewSheetCount, sheetsAboveCount }),
      { apiMock }
    );
    await screen.findByText('Blank Ballot');
    screen.getByText(remaining);
    expect(queryLocation(location)).toBeInTheDocument();
  }
);

test('says the scanner is holding the double-fed sheets in its output rollers', async () => {
  apiMock.expectGetSheetForReview(SHEET_ID, BLANK_BALLOT_SHEET);
  const { rerender } = renderInAppContext(
    renderQueuedReview({
      sheetsAboveCount: 2,
      doubleFed: true,
      isScanningRemainingSheets: true,
    }),
    { apiMock }
  );
  await screen.findByText('Blank Ballot');
  expect(screen.queryByText(/output rollers/)).toBeNull();

  rerender(
    wrapInAppContext(
      renderQueuedReview({ sheetsAboveCount: 2, doubleFed: true }),
      {
        apiMock,
      }
    )
  );
  screen.getByText(
    'The scanner is holding double-fed sheets in its output rollers. Leave them there until review is done.'
  );
  expect(queryLocation('under the top 2 sheets')).toBeInTheDocument();
});

test('waits for the scanner to return the sheets it fed before allowing review', async () => {
  apiMock.expectGetSheetForReview(SHEET_ID, BLANK_BALLOT_SHEET);
  const { rerender } = renderInAppContext(
    renderQueuedReview({
      reviewSheetCount: 2,
      sheetsAboveCount: 1,
      isScanningRemainingSheets: true,
    }),
    { apiMock }
  );
  await screen.findByText('Blank Ballot');
  screen.getByText('Scanning remaining sheets…');
  screen.getByText('Wait for the scanner to finish.');
  expect(queryLocation('under the top sheet')).toBeNull();
  expect(screen.queryByText('1 more sheet to review')).toBeNull();
  expect(screen.getButton('Confirm Sheet Removed')).toBeDisabled();
  expect(screen.getButton('Tabulate Sheet')).toBeDisabled();

  rerender(
    wrapInAppContext(
      renderQueuedReview({ reviewSheetCount: 2, sheetsAboveCount: 1 }),
      { apiMock }
    )
  );
  screen.getByText('1 more sheet to review');
  expect(queryLocation('under the top sheet')).toBeInTheDocument();
  expect(screen.queryByText('Wait for the scanner to finish.')).toBeNull();
  expect(screen.queryByText('Scanning remaining sheets…')).toBeNull();
  expect(screen.getButton('Confirm Sheet Removed')).toBeEnabled();
});

test('keeps showing the reviewed ballot until the next one loads', async () => {
  apiMock.expectGetSheetForReview(SHEET_ID, BLANK_BALLOT_SHEET);
  const { rerender } = renderInAppContext(
    renderQueuedReview({ reviewSheetCount: 3, sheetsAboveCount: 1 }),
    { apiMock }
  );
  await screen.findByText('Blank Ballot');
  screen.getByText('2 more sheets to review');

  const nextSheet = deferred<SheetForReview>();
  apiMock.apiClient.getSheetForReview
    .expectCallWith({ sheetId: 'next-sheet-id' })
    .returns(nextSheet.promise);
  rerender(
    wrapInAppContext(
      renderQueuedReview({
        sheetId: 'next-sheet-id',
        reviewSheetCount: 2,
        sheetsAboveCount: 2,
      }),
      { apiMock }
    )
  );
  await vi.waitFor(() => {
    expect(screen.getButton('Confirm Sheet Removed')).toBeDisabled();
  });
  screen.getByText('Blank Ballot');
  expect(screen.queryByText('1 more sheet to review')).toBeNull();
  expect(queryLocation('under the top 2 sheets')).toBeNull();

  nextSheet.resolve(
    buildSheetForReview({ type: 'InvalidSheet', reason: { type: 'unknown' } })
  );
  await screen.findByText('Unreadable');
  expect(screen.getButton('Confirm Sheet Removed')).toBeEnabled();
  screen.getByText('1 more sheet to review');
  expect(queryLocation('under the top 2 sheets')).toBeInTheDocument();
});
