import { useQuery } from '@tanstack/react-query';
import type {
  UsbDriveFileSelector,
  UsbDriveFilesApiMethods,
} from '@votingworks/backend';
import type * as grout from '@votingworks/grout';

type UsbDriveFilesApiClient = grout.Client<grout.Api<UsbDriveFilesApiMethods>>;

function createReactQueryApi(getApiClient: () => UsbDriveFilesApiClient) {
  return {
    listUsbDriveDirectory: {
      useQuery(input: {
        relativePath: string;
        selector: UsbDriveFileSelector;
      }) {
        const apiClient = getApiClient();
        return useQuery(
          ['listUsbDriveDirectory', input],
          () => apiClient.listUsbDriveDirectory(input),
          { staleTime: 0, refetchOnMount: 'always' }
        );
      },
    },
    searchUsbDrive: {
      useQuery(input: { selector: UsbDriveFileSelector }) {
        const apiClient = getApiClient();
        return useQuery(
          ['searchUsbDrive', input],
          () => apiClient.searchUsbDrive(input),
          { staleTime: 0, refetchOnMount: 'always' }
        );
      },
    },
  };
}

/** React Query wrappers for the shared USB drive files API. */
export type UsbDriveFilesReactQueryApi = ReturnType<typeof createReactQueryApi>;

/** Creates React Query wrappers for the shared USB drive files API. */
export function createUsbDriveFilesApi(
  getApiClient: () => UsbDriveFilesApiClient
): UsbDriveFilesReactQueryApi {
  return createReactQueryApi(getApiClient);
}
