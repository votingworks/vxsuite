import { keyframes } from 'styled-components';
import { styled } from './styled.ts';

import {
  BALLOT_SHEET_OUTLINE_PATH,
  BallotSheetGraphic,
} from './ballot_sheet_graphic.tsx';

const SHEET_CLIP_PATH_ID = 'BallotScanAnimation--sheet-mask';
const SCAN_GLOW_GRADIENT_ID = 'BallotScanAnimation--scan-glow';

/** Bounds of the {@link BallotSheetGraphic} sheet in its coordinate system. */
const VIEW_BOX = '64 143 394 369';

const SCAN_LINE_START_Y = 160;
const SCAN_LINE_TRAVEL_PX = 330;

const scanDown = keyframes`
  0% {
    opacity: 0;
    transform: translateY(0);
  }

  8% {
    opacity: 1;
  }

  90% {
    opacity: 1;
  }

  100% {
    opacity: 0;
    transform: translateY(${SCAN_LINE_TRAVEL_PX}px);
  }
`;

const scanPulse = keyframes`
  0%,
  100% {
    opacity: 0.25;
  }

  50% {
    opacity: 1;
  }
`;

const SheetSvg = styled.svg`
  color: ${(p) => p.theme.colors.primary};
  display: block;
  height: 13rem;
  margin-bottom: 1rem;
`;

const ScanLineGroup = styled.g`
  animation: ${scanDown} 2s ease-in-out infinite;

  @media (prefers-reduced-motion: reduce) {
    animation: ${scanPulse} 2.5s ease-in-out infinite;
    transform: translateY(${SCAN_LINE_TRAVEL_PX / 2}px);
  }
`;

const ScanLine = styled.rect`
  fill: currentColor;
`;

/**
 * An illustration of a ballot sheet being read by a scan line sweeping down
 * the page, for display while a ballot is being scanned. Decorative — pair it
 * with visible text describing the scan in progress. Under reduced motion the
 * line holds mid-sheet and breathes instead of traveling.
 */
export function BallotScanAnimation(): JSX.Element {
  return (
    <SheetSvg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={VIEW_BOX}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={SHEET_CLIP_PATH_ID}>
          <path d={BALLOT_SHEET_OUTLINE_PATH} />
        </clipPath>
        <linearGradient id={SCAN_GLOW_GRADIENT_ID} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0" />
          <stop offset="1" stopColor="currentColor" stopOpacity="1" />
        </linearGradient>
      </defs>
      <BallotSheetGraphic />
      <g clipPath={`url(#${SHEET_CLIP_PATH_ID})`}>
        <ScanLineGroup>
          <rect
            x="64"
            y={SCAN_LINE_START_Y - 50}
            width="394"
            height="50"
            fill={`url(#${SCAN_GLOW_GRADIENT_ID})`}
            opacity="0.25"
          />
          <ScanLine
            x="64"
            y={SCAN_LINE_START_Y}
            width="394"
            height="7"
            rx="3.5"
          />
        </ScanLineGroup>
      </g>
    </SheetSvg>
  );
}
