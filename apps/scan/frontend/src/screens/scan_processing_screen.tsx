import { H1, appStrings, styled } from '@votingworks/ui';
import { CenteredText, ScreenMainCenterChild } from '../components/layout.tsx';

export interface ScanProcessingScreenProps {
  isTestMode: boolean;
}

const StopSignSvg = styled.svg`
  fill: ${(p) => p.theme.colors.onBackground};
  height: 7rem;
  margin-bottom: 1rem;
  width: 7rem;
`;

const StopSignInnerBorder = styled.polygon`
  fill: none;
  stroke: ${(p) => p.theme.colors.background};
  stroke-width: 2.5px;
`;

const StopSignText = styled.text`
  fill: ${(p) => p.theme.colors.background};
  font-family: inherit;
  font-size: 22px;
  font-weight: 800;
  letter-spacing: 1px;
`;

// Monochrome (theme foreground/background) so it renders in every voter
// theme, including the high-contrast ones.
function StopSign(): JSX.Element {
  return (
    <StopSignSvg viewBox="0 0 100 100" aria-hidden="true">
      <polygon points="29.3,1 70.7,1 99,29.3 99,70.7 70.7,99 29.3,99 1,70.7 1,29.3" />
      <StopSignInnerBorder points="32.2,7.9 67.8,7.9 92.1,32.2 92.1,67.8 67.8,92.1 32.2,92.1 7.9,67.8 7.9,32.2" />
      <StopSignText x="50" y="58" textAnchor="middle">
        STOP
      </StopSignText>
    </StopSignSvg>
  );
}

export function ScanProcessingScreen({
  isTestMode,
}: ScanProcessingScreenProps): JSX.Element {
  return (
    <ScreenMainCenterChild voterFacing showTestModeBanner={isTestMode}>
      <StopSign />
      <CenteredText>
        <H1>{appStrings.titleScannerWaitWhileScanning()}</H1>
      </CenteredText>
    </ScreenMainCenterChild>
  );
}
