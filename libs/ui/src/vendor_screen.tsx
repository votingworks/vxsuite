import { Button } from './button.tsx';
import { Main } from './main.tsx';
import { Screen } from './screen.tsx';
import {
  type SignedHashValidationApiClient,
  SignedHashValidationButton,
} from './signed_hash_validation_button.tsx';
import { P } from './typography.tsx';
import { UnconfigureMachineButton } from './unconfigure_machine_button.tsx';

interface VendorScreenApiClient extends SignedHashValidationApiClient {
  rebootToVendorMenu: () => Promise<void>;
}

interface Props {
  apiClient: VendorScreenApiClient;
  canUnconfigure: boolean;
  logOut?: () => void;
  unconfigureMachine: () => Promise<void>;
}

export function VendorScreen({
  apiClient,
  canUnconfigure,
  logOut,
  unconfigureMachine,
}: Props): JSX.Element {
  return (
    <Screen>
      <Main centerChild>
        <P>
          <Button onPress={apiClient.rebootToVendorMenu} variant="primary">
            Reboot to Vendor Menu
          </Button>
        </P>
        <P>
          <UnconfigureMachineButton
            unconfigureMachine={unconfigureMachine}
            disabled={!canUnconfigure}
          />
        </P>
        <P>
          <SignedHashValidationButton apiClient={apiClient} />
        </P>
        {logOut ? (
          <P>
            <Button onPress={logOut}>Lock Machine</Button>
          </P>
        ) : (
          <P>Remove the card to leave this screen.</P>
        )}
      </Main>
    </Screen>
  );
}
