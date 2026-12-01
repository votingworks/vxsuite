import React from 'react';
import { isVxDev } from '@votingworks/utils';

import type { UsbDriveStatus } from '@votingworks/usb-drive';
import { styled } from './styled.ts';
import { Button } from './button.tsx';
import { UnconfigureMachineButton } from './unconfigure_machine_button.tsx';
import { ResetPollsToPausedButton } from './reset_polls_to_paused_button.tsx';
import { P } from './typography.tsx';
import { SetClockButton } from './set_clock.tsx';
import { ExportLogsButton } from './export_logs_modal.tsx';
import { ToggleUsbPortsButton } from './toggle_usb_ports_button.tsx';

interface Props {
  displayRemoveCardToLeavePrompt?: boolean;
  primaryText: React.ReactNode;
  unconfigureMachine: () => Promise<void>;
  resetPollsToPausedText?: string;
  resetPollsToPaused?: () => Promise<void>;
  isMachineConfigured: boolean;
  logOut: () => void;
  usbDriveStatus: UsbDriveStatus;
  additionalButtons?: React.ReactNode;
}

const ButtonGrid = styled.div`
  display: grid;
  grid-auto-rows: 1fr;
  gap: max(${(p) => p.theme.sizes.minTouchAreaSeparationPx}px, 0.25rem);
  grid-template-columns: 1fr 1fr;

  @media (orientation: landscape) {
    grid-template-columns: 1fr 1fr 1fr;
  }

  button {
    flex-wrap: nowrap;
    white-space: nowrap;
  }

  margin-bottom: 0.5rem;
`;

/**
 * A component for system administrator (formerly super admin) screen contents on non-VxAdmin
 * machines
 */
export function SystemAdministratorScreenContents({
  displayRemoveCardToLeavePrompt,
  primaryText,
  unconfigureMachine,
  resetPollsToPausedText,
  resetPollsToPaused,
  isMachineConfigured,
  logOut,
  additionalButtons,
  usbDriveStatus,
}: Props): JSX.Element {
  return (
    <React.Fragment>
      {displayRemoveCardToLeavePrompt && (
        <P>Remove the system administrator card to leave this screen.</P>
      )}
      <ButtonGrid>
        <UnconfigureMachineButton
          unconfigureMachine={unconfigureMachine}
          disabled={!isMachineConfigured}
        />
        {resetPollsToPausedText && (
          <ResetPollsToPausedButton
            resetPollsToPausedText={resetPollsToPausedText}
            resetPollsToPaused={resetPollsToPaused}
          />
        )}
        <ExportLogsButton usbDriveStatus={usbDriveStatus} />
        <SetClockButton logOut={logOut}>Set Date and Time</SetClockButton>
        {additionalButtons}
        <ToggleUsbPortsButton />
        {isVxDev() && <Button onPress={() => window.close()}>Quit</Button>}
      </ButtonGrid>
      <P>{primaryText}</P>
    </React.Fragment>
  );
}
