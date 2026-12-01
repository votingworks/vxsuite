import { ERROR_SCREEN_MESSAGES } from './error_boundary.tsx';
import { Main } from './main.tsx';
import { Screen } from './screen.tsx';
import { Caption, H1, P } from './typography.tsx';

export function SetupCardReaderPage(): JSX.Element {
  return (
    <Screen>
      <Main centerChild padded>
        <H1 align="center">Card Reader Not Detected</H1>
        <P align="center">{ERROR_SCREEN_MESSAGES.RESTART}</P>
        <Caption align="center">{ERROR_SCREEN_MESSAGES.REACH_OUT}</Caption>
      </Main>
    </Screen>
  );
}
