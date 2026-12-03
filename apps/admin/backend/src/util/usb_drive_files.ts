import { matchesGlob, normalize } from 'node:path';
import { getNodeEnv } from '@votingworks/backend';
import { getRealUsbDriveGlobPattern } from '@votingworks/usb-drive';
import { isIntegrationTest } from '@votingworks/utils';

/** Whether VxAdmin may import a file from this path. */
export function isImportableFilePath(filePath: string): boolean {
  return (
    getNodeEnv() !== 'production' ||
    isIntegrationTest() ||
    matchesGlob(normalize(filePath), getRealUsbDriveGlobPattern())
  );
}
