import React from 'react';
import { useHistory } from 'react-router-dom';
import { assertDefined, throwIllegalValue } from '@votingworks/basics';
import { Button, Modal, P } from '@votingworks/ui';
import { routerPaths } from '../router_paths.js';
import { createInProgressElectionFromFile } from '../api.js';
import { electionPackageErrorMessage } from '../utils/election_package_error.js';
import { useUsbDriveMountpoint } from '../hooks/use_usb_drive_mountpoint.js';

interface CloneElectionButtonProps {
  readonly disabled?: boolean;
}

export function CloneElectionButton({
  disabled,
}: CloneElectionButtonProps): JSX.Element {
  const history = useHistory();
  const cloneMutation = createInProgressElectionFromFile.useMutation();
  const usbDriveMountpoint = useUsbDriveMountpoint();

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
        Clone Election
      </Button>
      {errorMessage && (
        <Modal
          title="Unable to Clone Election"
          content={<P>{errorMessage}</P>}
          actions={<Button onPress={cloneMutation.reset}>Close</Button>}
          onOverlayClick={cloneMutation.reset}
        />
      )}
    </React.Fragment>
  );
}
