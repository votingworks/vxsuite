import React from 'react';
import {
  Button,
  PowerDownButton,
  SignedHashValidationButton,
  SystemAdministratorScreenContents,
} from '@votingworks/ui';
import type { ElectionDefinition, PollsState } from '@votingworks/types';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import { Screen } from '../components/layout.tsx';
import {
  unconfigureElection,
  logOut,
  resetPollsToPaused,
  useApiClient,
  getScannerStatus,
  beginImageSensorCalibration,
} from '../api.ts';
import { DiagnosticsScreen } from './diagnostics_screen.tsx';

interface SystemAdministratorScreenProps {
  electionDefinition?: ElectionDefinition;
  pollsState: PollsState;
  usbDrive: UsbDriveStatus;
}

export function SystemAdministratorScreen({
  electionDefinition,
  pollsState,
  usbDrive,
}: SystemAdministratorScreenProps): JSX.Element {
  const [isDiagnosticsScreenOpen, setIsDiagnosticsScreenOpen] =
    React.useState(false);
  const apiClient = useApiClient();
  const resetPollsToPausedMutation = resetPollsToPaused.useMutation();
  const unconfigureMutation = unconfigureElection.useMutation();
  const logOutMutation = logOut.useMutation();
  const scannerStatusQuery = getScannerStatus.useQuery();
  const beginImageSensorCalibrationMutation =
    beginImageSensorCalibration.useMutation();

  if (isDiagnosticsScreenOpen) {
    return (
      // @coverage-defer
      <DiagnosticsScreen onClose={() => setIsDiagnosticsScreenOpen(false)} />
    );
  }

  return (
    <Screen
      title="System Administrator Menu"
      voterFacing={false}
      showTestModeBanner={false}
      infoBarMode="admin"
      padded
      hideBallotCount
    >
      <SystemAdministratorScreenContents
        displayRemoveCardToLeavePrompt
        primaryText={
          <React.Fragment>
            To adjust settings for the current election, insert an election
            manager or poll worker card.
          </React.Fragment>
        }
        unconfigureMachine={() => unconfigureMutation.mutateAsync()}
        resetPollsToPausedText="The polls are closed and voting is complete. After resetting the polls to paused, it will be possible to re-open the polls and resume voting. All current cast vote records will be preserved."
        resetPollsToPaused={
          pollsState === 'polls_closed_final'
            ? () => resetPollsToPausedMutation.mutateAsync()
            : undefined
        }
        isMachineConfigured={Boolean(electionDefinition)}
        // @coverage-defer
        logOut={() => logOutMutation.mutate()}
        usbDriveStatus={usbDrive}
        additionalButtons={
          <React.Fragment>
            <Button onPress={() => setIsDiagnosticsScreenOpen(true)}>
              Diagnostics
            </Button>
            <Button
              disabled={
                !scannerStatusQuery.isSuccess ||
                scannerStatusQuery.data.state === 'disconnected'
              }
              onPress={() => beginImageSensorCalibrationMutation.mutate()}
            >
              Calibrate Image Sensors
            </Button>
            <SignedHashValidationButton apiClient={apiClient} />
            <PowerDownButton />
          </React.Fragment>
        }
      />
    </Screen>
  );
}
