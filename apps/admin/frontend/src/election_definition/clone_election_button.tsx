import React, { useContext } from 'react';
import { useHistory } from 'react-router-dom';
import { assertDefined, throwIllegalValue } from '@votingworks/basics';
import { Button, Modal, P } from '@votingworks/ui';
import { FILE_NOT_ON_USB_DRIVE_MESSAGE } from '@votingworks/utils';
import { routerPaths } from '../router_paths.ts';
import type { createInProgressElectionFromFile } from '../api.ts';
import { electionPackageErrorMessage } from '../utils/election_package_error.ts';
import { AppContext } from '../contexts/app_context.ts';

interface CloneElectionButtonProps {
  readonly cloneMutation: ReturnType<
    typeof createInProgressElectionFromFile.useMutation
  >;
  readonly disabled?: boolean;
}

export function CloneElectionButton({
  cloneMutation,
  disabled,
}: CloneElectionButtonProps): JSX.Element {
  const history = useHistory();
  const { usbDriveStatus } = useContext(AppContext);
  const usbDriveMountpoint =
    usbDriveStatus.status === 'mounted' ? usbDriveStatus.mountpoint : undefined;

  async function onPress() {
    const dialogResult = await assertDefined(window.kiosk).showOpenDialog({
      properties: ['openFile'],
      defaultPath: usbDriveMountpoint,
      filters: [{ name: '', extensions: ['zip', 'json'] }],
    });
    const [filePath] = dialogResult.filePaths;
    if (!filePath) return;
    cloneMutation.mutate(
      { filePath },
      {
        onSuccess: (result) => {
          if (result.isOk()) {
            history.push(routerPaths.electionDefinitionInfo(result.ok()));
          }
        },
      }
    );
  }

  const error = cloneMutation.data?.err();
  const errorMessage = (() => {
    if (!error) return undefined;
    switch (error.type) {
      case 'file-not-on-usb-drive':
        return FILE_NOT_ON_USB_DRIVE_MESSAGE;
      case 'invalid-package':
        return electionPackageErrorMessage(error.error);
      case 'invalid-election-file':
        return 'Invalid election definition file.';
      case 'unsupported-election':
      case 'invalid-election':
        return error.message;
      default: {
        throwIllegalValue(error, 'type');
      }
    }
  })();

  return (
    <React.Fragment>
      <Button disabled={disabled || cloneMutation.isLoading} onPress={onPress}>
        Create Election From Existing…
      </Button>
      {errorMessage && (
        <Modal
          title="Unable to Create Election"
          content={<P>{errorMessage}</P>}
          actions={<Button onPress={cloneMutation.reset}>Close</Button>}
          onOverlayClick={cloneMutation.reset}
        />
      )}
    </React.Fragment>
  );
}
