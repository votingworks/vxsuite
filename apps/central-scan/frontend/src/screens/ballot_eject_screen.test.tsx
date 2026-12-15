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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Unreadable');
  screen.getByText(
    'This ballot was not tabulated because there was a problem reading the ballot.'
  );
  screen.getByText(
    'Remove the ballot and reload it into the scanner to try again. If the error persists, remove the ballot for manual adjudication.'
  );
  expect(screen.getByRole('button').textContent).toEqual(
    'Confirm Ballot Removed'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    { apiMock }
  );

  await screen.findByText('Imprinted ID');
  screen.getByText('batch-1_0_0001');
});

test.each([
  [
    1,
    'The sheet scanned last was not counted. Move it from the top of the output tray to the input tray.',
  ],
  [
    4,
    'The 4 sheets scanned last were not counted. Move them from the top of the output tray to the input tray.',
  ],
])(
  'says how many sheets scanned last were not counted (%d)',
  async (uncountedSheetCount, notice) => {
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
        uncountedSheetCount={uncountedSheetCount}
        isFromManualPause={false}
      />,
      { apiMock }
    );

    await screen.findByText(notice);
  }
);

test('says when the scanner fed the ballot after scanning was paused', async () => {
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
      uncountedSheetCount={0}
      isFromManualPause
    />,
    { apiMock }
  );

  await screen.findByText(
    'Scanning was paused, but the scanner had already fed this ballot.'
  );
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Overvote');
  screen.getByText(
    'This ballot was not tabulated because an overvote was detected.'
  );
  screen.getByText(
    'Remove the ballot for manual adjudication or choose to tabulate it anyway.'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));

  apiMock.expectAcceptSheet();
  await userEvent.click(screen.getByText('Tabulate Ballot'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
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
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Undervote');
  screen.getByText(
    'This ballot was not tabulated because an undervote was detected.'
  );
  screen.getByText(
    'Remove the ballot for manual adjudication or choose to tabulate it anyway.'
  );

  // Undervoted contest is highlighted on the front image
  const ballotImages = screen.getAllByRole('img', { name: /ballot/i });
  expect(ballotImages[0]!.querySelectorAll('div')).toHaveLength(1);

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));

  apiMock.expectAcceptSheet();
  await userEvent.click(screen.getByText('Tabulate Ballot'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Blank Ballot');
  screen.getByText(
    'This ballot was not tabulated because no marks were detected.'
  );
  screen.getByText(
    'Remove the ballot for manual adjudication or choose to tabulate it anyway.'
  );

  // No highlights on a blank ballot — even though the layout has the
  // undervoted contest, the Blank Ballot case suppresses highlighting.
  const ballotImages = screen.getAllByRole('img', { name: /ballot/i });
  expect(ballotImages[0]!.querySelector('div')).not.toBeInTheDocument();

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));

  apiMock.expectAcceptSheet();
  await userEvent.click(screen.getByText('Tabulate Ballot'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Marginal Mark');
  screen.getByText(
    'This ballot was not tabulated because a marginal mark was detected. Marginal marks are not counted as votes.'
  );
  screen.getByText(
    'Remove the ballot for manual adjudication or choose to tabulate it anyway.'
  );

  const ballotImages = screen.getAllByRole('img', { name: /ballot/i });
  expect(ballotImages[0]!.querySelectorAll('div')).toHaveLength(1);
  expect(ballotImages[1]!.querySelectorAll('div')).toHaveLength(1);

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));

  apiMock.expectAcceptSheet();
  await userEvent.click(screen.getByText('Tabulate Ballot'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Undervote');
  expect(screen.queryByText('Marginal Mark')).not.toBeInTheDocument();

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Crossover Voting');
  screen.getByText(
    'This ballot was not tabulated because votes were detected in contests for more than one party. If tabulated, those votes will not be counted.'
  );
  screen.getByText(
    'Remove the ballot for manual adjudication or choose to tabulate it anyway.'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));

  apiMock.expectAcceptSheet();
  await userEvent.click(screen.getByText('Tabulate Ballot'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Official Ballot');
  screen.getByText(
    'This ballot was not tabulated because it is an official ballot but the scanner is in test ballot mode.'
  );
  screen.getByText('Remove the ballot before continuing.');
  expect(screen.getByRole('button').textContent).toEqual(
    'Confirm Ballot Removed'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    { apiMock }
  );

  await screen.findByText('Test Ballot');
  screen.getByText(
    'This ballot was not tabulated because it is a test ballot but the scanner is in official ballot mode.'
  );
  screen.getByText('Remove the ballot before continuing.');
  expect(screen.getByRole('button').textContent).toEqual(
    'Confirm Ballot Removed'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    { apiMock }
  );

  await screen.findByText('Wrong Election');
  screen.getByText('Ballot Election ID');
  screen.getByText('this-is');
  screen.getByText('Scanner Election ID');
  screen.getByText(
    formatBallotHash(readElectionGeneralDefinition().ballotHash)
  );

  expect(screen.queryAllByText('Tabulate Ballot').length).toEqual(0);

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Overvote');
  screen.getByText(
    'This ballot was not tabulated because an overvote was detected.'
  );

  expect(screen.queryByText('Tabulate Ballot')).not.toBeInTheDocument();

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Streak Detected');
  screen.getByText(
    'This ballot was not tabulated because the scanner needs to be cleaned.'
  );
  screen.getByText('Clean the scanner before continuing to scan ballots.');
  expect(screen.getByRole('button').textContent).toEqual(
    'Confirm Ballot Removed'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Unreadable');
  screen.getByText(
    'This ballot was not tabulated because there was a problem reading the ballot.'
  );
  expect(screen.getByRole('button').textContent).toEqual(
    'Confirm Ballot Removed'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Invalid Scale');
  screen.getByText('This ballot was printed at an invalid scale.');
  screen.getByText('Ballots must be printed full-scale.');
  expect(screen.getByRole('button').textContent).toEqual(
    'Confirm Ballot Removed'
  );

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Wrong Precinct');
  screen.getByText(
    "This ballot was not tabulated because the scanner is configured for a polling place that does not include the ballot's precinct."
  );
  expect(screen.queryAllByText('Tabulate Ballot').length).toEqual(0);

  apiMock.expectRejectSheet();
  await userEvent.click(screen.getByText('Confirm Ballot Removed'));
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
      uncountedSheetCount={0}
      isFromManualPause={false}
    />,
    {
      apiMock,
    }
  );

  await screen.findByText('Blank Ballot');
  const rejectButton = screen.getButton('Confirm Ballot Removed');
  const acceptButton = screen.getButton('Tabulate Ballot');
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
}: {
  sheetId?: string;
  sheetsAboveCount?: number;
  reviewSheetCount?: number;
  isScanningRemainingSheets?: boolean;
}): JSX.Element {
  return (
    <BallotEjectScreen
      isTestMode
      sheetId={sheetId}
      sheetsAboveCount={sheetsAboveCount}
      reviewSheetCount={reviewSheetCount}
      isScanningRemainingSheets={isScanningRemainingSheets}
      uncountedSheetCount={0}
      isFromManualPause={false}
    />
  );
}

const BLANK_BALLOT_SHEET = buildSheetForReview({
  type: 'NeedsReviewSheet',
  reasons: [{ type: AdjudicationReason.BlankBallot }],
});

test.each([
  [
    2,
    1,
    '1 more ballot to review',
    'The ballot is under the top sheet in the output tray.',
  ],
  [
    4,
    3,
    '3 more ballots to review',
    'The ballot is under the top 3 sheets in the output tray.',
  ],
])(
  'says how many ballots remain to review and where this one is (%d)',
  async (reviewSheetCount, sheetsAboveCount, remaining, location) => {
    apiMock.expectGetSheetForReview(SHEET_ID, BLANK_BALLOT_SHEET);
    renderInAppContext(
      renderQueuedReview({ reviewSheetCount, sheetsAboveCount }),
      { apiMock }
    );
    await screen.findByText('Blank Ballot');
    screen.getByText(remaining);
    screen.getByText(location);
  }
);

test('waits for the scanner to return the sheets it fed before allowing review', async () => {
  apiMock.expectGetSheetForReview(SHEET_ID, BLANK_BALLOT_SHEET);
  const { rerender } = renderInAppContext(
    renderQueuedReview({
      reviewSheetCount: 2,
      isScanningRemainingSheets: true,
    }),
    { apiMock }
  );
  await screen.findByText('Blank Ballot');
  screen.getByText('Scanning remaining sheets…');
  expect(screen.queryByText('1 more ballot to review')).toBeNull();
  expect(screen.getButton('Confirm Ballot Removed')).toBeDisabled();
  expect(screen.getButton('Tabulate Ballot')).toBeDisabled();

  rerender(
    wrapInAppContext(renderQueuedReview({ reviewSheetCount: 2 }), { apiMock })
  );
  screen.getByText('1 more ballot to review');
  expect(screen.queryByText('Scanning remaining sheets…')).toBeNull();
  expect(screen.getButton('Confirm Ballot Removed')).toBeEnabled();
});

test('keeps showing the reviewed ballot until the next one loads', async () => {
  apiMock.expectGetSheetForReview(SHEET_ID, BLANK_BALLOT_SHEET);
  const { rerender } = renderInAppContext(
    renderQueuedReview({ reviewSheetCount: 2 }),
    { apiMock }
  );
  await screen.findByText('Blank Ballot');

  const nextSheet = deferred<SheetForReview>();
  apiMock.apiClient.getSheetForReview
    .expectCallWith({ sheetId: 'next-sheet-id' })
    .returns(nextSheet.promise);
  rerender(
    wrapInAppContext(renderQueuedReview({ sheetId: 'next-sheet-id' }), {
      apiMock,
    })
  );
  await vi.waitFor(() => {
    expect(screen.getButton('Confirm Ballot Removed')).toBeDisabled();
  });
  screen.getByText('Blank Ballot');

  nextSheet.resolve(
    buildSheetForReview({ type: 'InvalidSheet', reason: { type: 'unknown' } })
  );
  await screen.findByText('Unreadable');
  expect(screen.getButton('Confirm Ballot Removed')).toBeEnabled();
});
