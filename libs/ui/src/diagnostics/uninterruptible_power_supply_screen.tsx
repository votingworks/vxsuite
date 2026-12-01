import { H2, P } from '../typography.tsx';
import { Button } from '../button.tsx';
import { ButtonBar } from '../modal.tsx';
import { Main } from '../main.tsx';
import { Screen } from '../screen.tsx';

export interface UpsSectionProps {
  passTest: () => void;
  failTest: () => void;
}

export function UninterruptiblePowerSupplyScreen({
  passTest,
  failTest,
}: UpsSectionProps): JSX.Element {
  return (
    <Screen>
      <Main flexColumn padded>
        <H2>Uninterruptible Power Supply Test</H2>
        <P>
          Confirm the uninterruptible power supply is connected and fully
          charged.
        </P>
        <ButtonBar style={{ marginTop: '0.5rem' }}>
          <Button icon="Done" onPress={passTest}>
            UPS Is Fully Charged
          </Button>
          <Button icon="Cancel" onPress={failTest}>
            UPS Is Not Fully Charged
          </Button>
        </ButtonBar>
      </Main>
    </Screen>
  );
}
