import { H1, LoadingAnimation } from '@votingworks/ui';
import { CenteredText, ScreenMainCenterChild } from '../components/layout.tsx';

export function LoadingConfigurationScreen(): JSX.Element {
  return (
    <ScreenMainCenterChild voterFacing={false} showTestModeBanner={false}>
      <LoadingAnimation />
      <CenteredText>
        <H1>Loading Configuration…</H1>
      </CenteredText>
    </ScreenMainCenterChild>
  );
}
