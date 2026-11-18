// Import the rest of our application.
import { fileURLToPath } from 'node:url';
import { BaseLogger, LogSource, LogEventId } from '@votingworks/logging';
import {
  handleUncaughtExceptions,
  loadEnvVarsFromDotenvFiles,
} from '@votingworks/backend';
import * as server from './server.js';

export type { Api } from './app.js';
export type { BackupStatus } from './backup/create/index.js';
export type { BackupDetails } from './backup/backup_manifest.js';
export type { BackupProgressEvent } from './backup/progress.js';
export type { ClientApi } from './client_app.js';
export type {
  ElectionDefinitionApi,
  ElectionPackageRenderingStatus,
} from './election_definition/api.js';
export type {
  ElectionDefinitionPackage,
  ElectionPackageProgress,
} from './election_definition/store.js';
export type { ElectionImportError } from './election_definition/election_import.js';
export type {
  BackupListing,
  AvailableBackup,
  RestoreApi,
} from './restore_app.js';
export type { RestoreStatus } from './backup/restore/index.js';
export type { PeerApi } from './peer_app.js';
export type { TallyReportSpec } from './reports/tally_report.js';
export type { BallotCountReportSpec } from './reports/ballot_count_report.js';
export type {
  TallyReportWarning,
  BallotCountReportWarning,
} from './reports/warnings.js';
export type { NetworkConnectionStatus } from './client_app.js';
export * from './types.js';

loadEnvVarsFromDotenvFiles();

const logger = new BaseLogger(LogSource.VxAdminService);

async function main(): Promise<number> {
  handleUncaughtExceptions(logger);

  await server.start({});
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main()
    .catch((error) => {
      logger.log(LogEventId.ApplicationStartup, 'system', {
        message: `Error in starting Admin Service: ${error.stack}`,
        disposition: 'failure',
      });
      return 1;
    })
    .then((code) => {
      process.exitCode = code;
    });
}
