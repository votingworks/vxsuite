import { css, keyframes } from 'styled-components';
import { styled } from './styled.ts';

import { BallotSheetGraphic } from './ballot_sheet_graphic.tsx';
import { Svg } from './svg.tsx';

export type BallotFeedLocation = 'bottom' | 'top';

export interface InsertBallotImageProps {
  disableAnimation?: boolean;
  /** @default 'top' */
  ballotFeedLocation?: BallotFeedLocation;
}

const ballotFeedAnimationKeyframes = keyframes`
  0% {
    opacity: 1;
    transform: translateY(0);
  }
  10% {
    transform: translateY(-6.5%);
  }
  40% {
    transform: translateY(-6.5%);
  }
  60% {
    transform: translateY(-70%);
    opacity: 1;
  }
  80% {
    opacity: 0;
    transform: translateY(-70%);
  }
  81% {
    opacity: 0;
    transform: translateY(0%);
  }
  100% {
    opacity: 1;
    transform: translateY(0%);
  }
`;

interface BallotSheetProps {
  disableAnimation?: boolean;
}

const ballotSheetAnimation = css`
  animation: ${ballotFeedAnimationKeyframes} 4s ease-in-out infinite;
`;

const BallotSheetGroup = styled.g<BallotSheetProps>`
  ${(p) => (p.disableAnimation ? undefined : ballotSheetAnimation)}
`;

export function InsertBallotImage(props: InsertBallotImageProps): JSX.Element {
  const { ballotFeedLocation = 'top', disableAnimation } = props;

  return (
    <Svg.FullScreenSvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
      <defs>
        <clipPath id="InsertBallotImage--ballot-feed-mask">
          <rect x="0" y="140" width="512" height="372" />
        </clipPath>
      </defs>
      <Svg.ForegroundFillPath d="M484.9,139.15v26.6H27.1v-26.6H484.9m12.4-21.1H14.7a8.7,8.7,0,0,0-8.7,8.7v51.4a8.71,8.71,0,0,0,8.7,8.71H497.3a8.71,8.71,0,0,0,8.7-8.71v-51.4a8.7,8.7,0,0,0-8.7-8.7Z" />
      <g>
        <g clipPath="url(#InsertBallotImage--ballot-feed-mask)">
          <BallotSheetGroup disableAnimation={disableAnimation}>
            <BallotSheetGraphic />
          </BallotSheetGroup>
        </g>
      </g>
      {ballotFeedLocation === 'bottom' && (
        <g>
          <Svg.PrimaryFillPath d="M256 104.53C255.397 104.529 254.803 104.391 254.261 104.128C253.719 103.865 253.244 103.483 252.87 103.01L211.57 50.59C211.11 50.0008 210.825 49.2947 210.746 48.5516C210.668 47.8085 210.798 47.0582 211.124 46.3858C211.45 45.7133 211.958 45.1456 212.59 44.7469C213.222 44.3482 213.953 44.1345 214.7 44.13H231.63V4C231.63 2.93913 232.051 1.92172 232.802 1.17157C233.552 0.421427 234.569 0 235.63 0L276.41 0C277.471 0 278.488 0.421427 279.238 1.17157C279.989 1.92172 280.41 2.93913 280.41 4V44.13H297.3C298.047 44.1345 298.778 44.3482 299.41 44.7469C300.042 45.1456 300.55 45.7133 300.876 46.3858C301.201 47.0582 301.332 47.8085 301.254 48.5516C301.175 49.2947 300.889 50.0008 300.43 50.59L259.13 103C258.757 103.475 258.282 103.859 257.74 104.124C257.198 104.389 256.603 104.528 256 104.53ZM222.92 52.11L256 94.1L289.08 52.1H276.39C275.329 52.1 274.312 51.6786 273.562 50.9284C272.811 50.1783 272.39 49.1609 272.39 48.1V8H239.6V48.12C239.6 49.1809 239.179 50.1983 238.428 50.9484C237.678 51.6986 236.661 52.12 235.6 52.12L222.92 52.11Z" />
          <Svg.PrimaryFillPath d="M276.39 3.98999H235.61V48.12H214.7L256 100.54L297.3 48.12H276.39V3.98999Z" />
        </g>
      )}
    </Svg.FullScreenSvg>
  );
}
