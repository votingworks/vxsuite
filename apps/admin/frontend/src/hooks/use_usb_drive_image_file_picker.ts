import { useContext } from 'react';
import { assertDefined, err, ok, type Optional } from '@votingworks/basics';
import {
  IMAGE_MIME_TYPES_BY_EXTENSION,
  type PickImageFile,
} from '@votingworks/election-definition-ui';
import { useElectionDefinitionApiClient } from '../api.ts';
import { AppContext } from '../contexts/app_context.ts';

function imageType(fileName: string): string {
  const extension = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
  return IMAGE_MIME_TYPES_BY_EXTENSION[extension] ?? '';
}

export function useUsbDriveImageFilePicker(): Optional<PickImageFile> {
  const apiClient = useElectionDefinitionApiClient();
  const { usbDriveStatus } = useContext(AppContext);
  const usbDriveMountpoint =
    usbDriveStatus.status === 'mounted' ? usbDriveStatus.mountpoint : undefined;
  if (!window.kiosk) {
    return undefined;
  }

  async function pickImageFile(): ReturnType<PickImageFile> {
    const dialogResult = await assertDefined(window.kiosk).showOpenDialog({
      properties: ['openFile'],
      defaultPath: usbDriveMountpoint,
      filters: [
        { name: '', extensions: Object.keys(IMAGE_MIME_TYPES_BY_EXTENSION) },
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
  }

  return pickImageFile;
}
