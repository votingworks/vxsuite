import type { ElectionPackageConfigurationError } from '@votingworks/types';
import { throwIllegalValue } from '@votingworks/basics';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import { systemLimitViolationToString } from '@votingworks/utils';
import { FullScreenIconWrapper, Icons } from './icons.tsx';
import { UsbDriveImage } from './usb_drive_image.tsx';
import { FullScreenMessage } from './full_screen_message.tsx';

export interface UnconfiguredElectionScreenProps {
  usbDriveStatus: UsbDriveStatus;
  isElectionManagerAuth: boolean;
  backendConfigError?: ElectionPackageConfigurationError;
  machineName: 'VxScan' | 'VxMark' | 'VxMarkScan' | 'VxCentralScan' | 'VxPrint';
}

export function UnconfiguredElectionScreen({
  usbDriveStatus,
  isElectionManagerAuth,
  backendConfigError,
  machineName,
}: UnconfiguredElectionScreenProps): JSX.Element {
  if (usbDriveStatus.status !== 'mounted') {
    return (
      <FullScreenMessage
        title="Insert a USB drive containing a configuration package"
        image={<UsbDriveImage />}
      />
    );
  }

  const errorMessage = (() => {
    if (!isElectionManagerAuth) {
      return `Only election managers can configure ${machineName}.`;
    }

    if (!backendConfigError) {
      return undefined;
    }

    // @coverage-defer
    switch (backendConfigError.type) {
      case 'no_election_package':
        return 'No configuration package found on the inserted USB drive. Save a configuration package in VxAdmin.';
      // The frontend should prevent auth_required_before_election_package_load
      // but we enforce it for redundancy
      case 'auth_required_before_election_package_load':
        return 'Insert an election manager card before configuring.';
      case 'election_package_authentication_error':
        return 'Error authenticating configuration package. Try exporting it from VxAdmin again.';
      case 'election_key_mismatch':
        return 'The most recent configuration package found is for a different election.';
      case 'no_ballots':
        return 'No ballots were found in the configuration package.';
      case 'system_limit_violation':
        return systemLimitViolationToString(backendConfigError.violation);
      default: {
        throwIllegalValue(backendConfigError);
      }
    }
  })();

  if (errorMessage) {
    return (
      <FullScreenMessage
        title={`Failed to configure ${machineName}`}
        image={
          <FullScreenIconWrapper>
            <Icons.Warning color="warning" />
          </FullScreenIconWrapper>
        }
      >
        {errorMessage}
      </FullScreenMessage>
    );
  }

  return (
    <FullScreenMessage
      title={`Configuring ${machineName} from USB drive…`}
      image={
        <FullScreenIconWrapper>
          <Icons.Loading />
        </FullScreenIconWrapper>
      }
    />
  );
}
