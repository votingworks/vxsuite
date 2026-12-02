import { err, ok, type Optional } from '@votingworks/basics';
import type { PickImageFile } from '@votingworks/election-definition-ui';
import { useElectionDefinitionApiClient } from '../api.js';
import { useUsbDriveMountpoint } from './use_usb_drive_mountpoint.js';

const IMAGE_TYPES_BY_EXTENSION: Readonly<Record<string, string>> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

function imageType(fileName: string): string {
  const extension = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
  return IMAGE_TYPES_BY_EXTENSION[extension] ?? '';
}

export function usePickImageFileFromUsbDrive(): Optional<PickImageFile> {
  const apiClient = useElectionDefinitionApiClient();
  const usbDriveMountpoint = useUsbDriveMountpoint();
  const { kiosk } = window;
  if (!kiosk) {
    return undefined;
  }

  return async () => {
    const dialogResult = await kiosk.showOpenDialog({
      properties: ['openFile'],
      defaultPath: usbDriveMountpoint,
      filters: [
        { name: '', extensions: Object.keys(IMAGE_TYPES_BY_EXTENSION) },
      ],
    });
    const [filePath] = dialogResult.filePaths;
    if (!filePath) {
      return undefined;
    }
    const result = await apiClient.readImageFile({ filePath });
    if (result.isErr()) {
      return err(result.err());
    }
    const fileName = filePath.slice(filePath.lastIndexOf('/') + 1);
    return ok(
      new File([new Uint8Array(result.ok())], fileName, {
        type: imageType(fileName),
      })
    );
  };
}
