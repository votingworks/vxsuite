/* oxlint-disable no-restricted-globals -- runs in the browser */
import './polyfills.ts';
import {
  type BaseBallotProps,
  HmpbBallotPaperSize,
  type BallotStyle,
  BallotType,
  getContests,
  safeParseElection,
  type Election,
  unsafeParse,
  HmpbBallotPaperSizeSchema,
} from '@votingworks/types';
import { assertDefined } from '@votingworks/basics';
import {
  type BallotPageTemplate,
  gridHeightToPixels,
  gridWidthToPixels,
  measureTimingMarkGrid,
  renderBallotTemplate,
} from '../render_common.tsx';
import { createBrowserPreviewRenderer } from './browser_preview_renderer.tsx';
import { createTestVotes, markBallotDocument } from '../mark_ballot.tsx';
import {
  BUBBLE_CLASS,
  type OptionInfo,
  PAGE_CLASS,
} from '../ballot_components.tsx';
import {
  type BallotTemplateId,
  ballotTemplates,
} from '../ballot_templates/index.ts';

/**
 * The ID of the element that marks the document as done for the test.
 */
export const DONE_MARKER_ID = 'done-marker';

function isBallotTemplateId(id: string): id is BallotTemplateId {
  return id in ballotTemplates;
}

function getTemplate(templateId: string | null) {
  if (!templateId) {
    return ballotTemplates.VxDefaultBallot;
  }

  if (!isBallotTemplateId(templateId)) {
    throw new Error(`Unrecognized template ID: ${templateId}`);
  }
  return ballotTemplates[templateId];
}

interface Config {
  election: Election;
  ballotStyle: BallotStyle;
  baseBallotProps: BaseBallotProps;
  template: BallotPageTemplate<BaseBallotProps>;
}

async function loadConfigFromSearchParams(url: URL): Promise<Config> {
  const electionUrl =
    url.searchParams.get('election-url') ??
    '/hmpb-fixtures/vx-general-election/legal-en/election.json';
  const paperSize = unsafeParse(
    HmpbBallotPaperSizeSchema,
    url.searchParams.get('paper-size') ?? HmpbBallotPaperSize.Legal
  );
  const watermark = url.searchParams.get('watermark') ?? undefined;
  const languages = url.searchParams.getAll('lang');
  const template = url.searchParams.get('template');
  const response = await fetch(electionUrl);
  const election = safeParseElection(await response.json()).unsafeUnwrap();
  const ballotStyle: BallotStyle = {
    // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
    ...election.ballotStyles[0]!,
    languages: languages.length
      ? languages
      : ['es-US', 'en'].filter((lang) => lang in election.ballotStrings),
  };
  const exampleBallotProps: BaseBallotProps = {
    election: {
      ...election,
      ballotLayout: {
        ...election.ballotLayout,
        paperSize,
      },
      ballotStyles: [ballotStyle],
    },
    ballotStyle,
    // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
    precinctId: ballotStyle.precincts[0]!,
    ballotType: BallotType.Absentee,
    ballotMode: 'test',
    watermark,
  };

  return {
    election,
    ballotStyle,
    template: getTemplate(template),
    baseBallotProps: exampleBallotProps,
  };
}

/**
 * This preview script can be edited to preview ballot templates in a browser
 * while they are being developed. It allows you to use the browser's developer
 * tools to inspect the DOM and debug any rendering/layout issues.
 */
export async function main(): Promise<void> {
  const { election, ballotStyle, baseBallotProps, template } =
    await loadConfigFromSearchParams(new URL(location.href));

  const renderer = createBrowserPreviewRenderer();
  const orderings = ballotStyle.orderedCandidatesByContest;
  const document = (
    await renderBallotTemplate(renderer, template, orderings, baseBallotProps)
  ).unsafeUnwrap();

  // Mark some votes
  const contests = getContests({ election, ballotStyle });
  const { votes, unmarkedWriteIns } = createTestVotes(contests);
  await markBallotDocument(document, votes, unmarkedWriteIns);

  // Outline write-in areas
  const pages = await document.inspectElements(`.${PAGE_CLASS}`);
  for (const [i, page] of pages.entries()) {
    const pageNumber = i + 1;
    const grid = await measureTimingMarkGrid(document, pageNumber);
    const bubbles = await document.inspectElements(
      `.${PAGE_CLASS}[data-page-number="${pageNumber}"] .${BUBBLE_CLASS}`
    );
    const pageElement = assertDefined(
      window.document.querySelector(
        `.${PAGE_CLASS}[data-page-number="${pageNumber}"]`
      )
    );
    const writeInAreaOverlay = window.document.createElement('div');
    writeInAreaOverlay.style.position = 'absolute';
    writeInAreaOverlay.style.left = '0';
    writeInAreaOverlay.style.top = '0';
    writeInAreaOverlay.style.width = '100%';
    writeInAreaOverlay.style.height = '100%';
    pageElement.appendChild(writeInAreaOverlay);
    for (const bubble of bubbles) {
      const optionInfo = JSON.parse(bubble.data.optionInfo) as OptionInfo;
      if (optionInfo.type === 'write-in') {
        const { writeInArea } = optionInfo;
        const writeInAreaElement = window.document.createElement('div');
        writeInAreaElement.style.position = 'absolute';
        writeInAreaElement.style.left = `${
          bubble.x +
          bubble.width / 2 -
          page.x -
          gridWidthToPixels(grid, writeInArea.left)
        }px`;
        writeInAreaElement.style.top = `${
          bubble.y +
          bubble.height / 2 -
          page.y -
          gridHeightToPixels(grid, writeInArea.top)
        }px`;
        writeInAreaElement.style.width = `${gridWidthToPixels(
          grid,
          Math.abs(writeInArea.left + writeInArea.right)
        )}px`;
        writeInAreaElement.style.height = `${gridHeightToPixels(
          grid,
          writeInArea.top + writeInArea.bottom
        )}px`;
        writeInAreaElement.style.border = '1px solid red';
        writeInAreaOverlay.appendChild(writeInAreaElement);
      }
    }
  }

  const doneMarkerElement = window.document.createElement('div');
  doneMarkerElement.style.display = 'none';
  doneMarkerElement.id = DONE_MARKER_ID;
  window.document.body.appendChild(doneMarkerElement);
}
