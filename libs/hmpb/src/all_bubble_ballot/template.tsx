import {
  ballotPaperDimensions,
  type BaseBallotProps,
  type Contest,
  type HmpbBallotPaperSize,
} from '@votingworks/types';
import { assert, ok, type Result } from '@votingworks/basics';
import type {
  BallotPageTemplate,
  ContentComponentResult,
  BallotLayoutError,
} from '../render_common.tsx';
import {
  Page,
  pageMarginsInches,
  TimingMarkGrid,
} from '../ballot_components.tsx';
import type { RenderScratchpad } from '../renderer.tsx';
import { allBubbleBallotConfig } from './config.ts';
import { allBubbleBallotPositions } from './election.ts';
import { Footer } from './footer.tsx';
import { BaseStyles } from '../base_styles.tsx';

/**
 * NOTE: This template does not render a full ballot. Bubbles are stamped onto
 * the empty grid PDF after initial render.
 *
 * See all_bubble_ballot_fixtures.ts.
 */
export function allBubbleBallotTemplate(
  paperSize: HmpbBallotPaperSize
): BallotPageTemplate<BaseBallotProps> {
  const config = allBubbleBallotConfig(paperSize);

  function BallotPageFrame({
    election,
    pageNumber,
    totalPages,
    children,
  }: BaseBallotProps & {
    pageNumber: number;
    totalPages?: number;
    children: JSX.Element;
  }): Result<JSX.Element, BallotLayoutError> {
    const dimensions = ballotPaperDimensions(election.ballotLayout.paperSize);
    return ok(
      <Page
        key={pageNumber}
        pageNumber={pageNumber}
        dimensions={dimensions}
        margins={pageMarginsInches}
      >
        <TimingMarkGrid pageDimensions={dimensions}>
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              padding: '0.05in',
            }}
          >
            <div
              style={{
                flex: 1,
                // Prevent this flex item from overflowing its container
                // https://stackoverflow.com/a/66689926
                minHeight: 0,
              }}
            >
              {children}
            </div>
            <Footer pageNumber={pageNumber} totalPages={totalPages} />
          </div>
        </TimingMarkGrid>
      </Page>
    );
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async function BallotPageContent(
    _props: BaseBallotProps,
    contests: readonly Contest[],
    _scratchpad: RenderScratchpad
  ): Promise<ContentComponentResult> {
    assert(contests.length > 0);
    return ok({
      currentPageElement: <div />,
      leftoverContests: contests.slice(1),
    });
  }

  return {
    stylesComponent: BaseStyles,
    frameComponent: BallotPageFrame,
    contestsForBallot: (_, props) => props.election.contests,
    contentComponent: BallotPageContent,
    isAllBubbleBallot: true,
    ballotPositions: () => allBubbleBallotPositions(config),
  };
}
