import {
  Caption,
  H2,
  P,
  Icons,
  UnconfigureMachineButton,
  CurrentDateAndTime,
  SetClockButton,
  ExportLogsButton,
  SignedHashValidationButton,
  ToggleUsbPortsButton,
} from '@votingworks/ui';
import { useContext } from 'react';
import { NavigationScreen } from '../navigation_screen.tsx';
import { AppContext } from '../contexts/app_context.ts';
import { logOut, unconfigure, useApiClient } from '../api.ts';

export interface SystemAdministratorSettingsScreenProps {
  isBatchOpen: boolean;
}

export function SystemAdministratorSettingsScreen({
  isBatchOpen,
}: SystemAdministratorSettingsScreenProps): JSX.Element {
  const { electionDefinition, usbDriveStatus } = useContext(AppContext);
  const apiClient = useApiClient();
  const unconfigureMutation = unconfigure.useMutation();
  const logOutMutation = logOut.useMutation();

  return (
    <NavigationScreen title="Settings">
      <H2>Election</H2>
      <P>
        <Icons.Info /> To adjust settings for the current election, please
        insert an election manager card.
      </P>
      <P>
        <UnconfigureMachineButton
          unconfigureMachine={async () => {
            try {
              await unconfigureMutation.mutateAsync({
                ignoreBackupRequirement: true,
              });
            } catch {
              // Handled by default query client error handling
            }
          }}
          disabled={isBatchOpen || !electionDefinition}
        />
      </P>
      {isBatchOpen && (
        <Caption>
          <Icons.Warning color="warning" /> You cannot unconfigure this machine
          while a batch is in progress.
        </Caption>
      )}
      <H2>Logs</H2>
      <ExportLogsButton usbDriveStatus={usbDriveStatus} />
      <H2>Date and Time</H2>
      <P>
        <CurrentDateAndTime />
      </P>
      {/* @coverage-defer */}
      <SetClockButton logOut={() => logOutMutation.mutate()}>
        Set Date and Time
      </SetClockButton>
      <H2>Security</H2>
      <P>
        <SignedHashValidationButton apiClient={apiClient} />
      </P>
      <P>
        <ToggleUsbPortsButton />
      </P>
    </NavigationScreen>
  );
}
