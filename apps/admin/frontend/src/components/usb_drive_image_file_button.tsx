import React, { useContext, useEffect, useState } from 'react';
import { assertDefined, err, ok } from '@votingworks/basics';
import {
  IMAGE_MIME_TYPES_BY_EXTENSION,
  type ImageFileButtonProps,
} from '@votingworks/election-definition-ui';
import { Button, Modal, P } from '@votingworks/ui';
import type { UsbPartitionMountpoint } from '@votingworks/usb-drive';
import {
  type ElectionDefinitionApiClient,
  useElectionDefinitionApiClient,
} from '../api.ts';
import { AppContext } from '../contexts/app_context.ts';

function imageType(fileName: string): string {
  const extension = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
  return IMAGE_MIME_TYPES_BY_EXTENSION[extension] ?? '';
}

async function pickImageFile({
  apiClient,
  usbDriveMountpoint,
  onPick,
}: {
  apiClient: ElectionDefinitionApiClient;
  usbDriveMountpoint: UsbPartitionMountpoint;
  onPick: ImageFileButtonProps['onPick'];
}): Promise<void> {
  const dialogResult = await assertDefined(window.kiosk).showOpenDialog({
    properties: ['openFile'],
    defaultPath: usbDriveMountpoint,
    filters: [
      { name: '', extensions: Object.keys(IMAGE_MIME_TYPES_BY_EXTENSION) },
    ],
  });
  const [filePath] = dialogResult.filePaths;
  if (!filePath) {
    return;
  }
  const result = await apiClient.readImageFile({ filePath });
  if (result.isErr()) {
    return onPick(err(result.err()));
  }
  const fileName = filePath.slice(filePath.lastIndexOf('/') + 1);
  await onPick(
    ok(
      new File([new Uint8Array(result.ok())], fileName, {
        type: imageType(fileName),
      })
    )
  );
}

export function UsbDriveImageFileButton({
  buttonProps,
  disabled,
  'aria-label': ariaLabel,
  children,
  onPick,
}: ImageFileButtonProps): JSX.Element {
  const apiClient = useElectionDefinitionApiClient();
  const { usbDriveStatus } = useContext(AppContext);
  const usbDriveMountpoint =
    usbDriveStatus.status === 'mounted' ? usbDriveStatus.mountpoint : undefined;
  const [isWaitingForUsbDrive, setIsWaitingForUsbDrive] = useState(false);

  useEffect(() => {
    if (isWaitingForUsbDrive && usbDriveMountpoint) {
      setIsWaitingForUsbDrive(false);
      void pickImageFile({ apiClient, usbDriveMountpoint, onPick });
    }
  }, [isWaitingForUsbDrive, usbDriveMountpoint, apiClient, onPick]);

  function onPress() {
    if (usbDriveMountpoint) {
      void pickImageFile({ apiClient, usbDriveMountpoint, onPick });
    } else {
      setIsWaitingForUsbDrive(true);
    }
  }

  function closeNoUsbDriveModal() {
    setIsWaitingForUsbDrive(false);
  }

  return (
    <React.Fragment>
      <Button
        {...buttonProps}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        onPress={onPress}
      >
        {children}
      </Button>
      {isWaitingForUsbDrive && (
        <Modal
          title="No USB Drive Detected"
          content={<P>Insert a USB drive to upload an image.</P>}
          actions={<Button onPress={closeNoUsbDriveModal}>Cancel</Button>}
          onOverlayClick={closeNoUsbDriveModal}
        />
      )}
    </React.Fragment>
  );
}
