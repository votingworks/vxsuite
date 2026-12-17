// Import the rest of our application.
import { fileURLToPath } from 'node:url';
import { BaseLogger, LogSource, LogEventId } from '@votingworks/logging';
import {
  handleUncaughtExceptions,
  loadEnvVarsFromDotenvFiles,
} from '@votingworks/backend';
import * as server from './server.ts';

export type { Api } from './app.ts';
export type { BackupStatus } from './backup/create/index.ts';
export type { BackupDetails } from './backup/backup_manifest.ts';
export type { BackupProgressEvent } from './backup/progress.ts';
export type { ClientApi } from './client_app.ts';
export type {
  ElectionDefinitionApi,
  ElectionPackageRenderingStatus,
} from './election_definition/api.ts';
export type {
  ElectionDefinitionPackage,
  ElectionPackageProgress,
} from './election_definition/store.ts';
export type { ElectionImportError } from './election_definition/election_import.ts';
export type {
  AudioImportError,
  AudioImportResult,
  AudioString,
  InvalidAudioEntry,
} from './election_definition/audio.ts';
export type {
  TranslatedString,
  TranslationsImportError,
  TranslationsImportResult,
  TranslationsImportWarning,
} from './election_definition/translations.ts';
export type {
  BackupListing,
  AvailableBackup,
  RestoreApi,
} from './restore_app.ts';
export type { RestoreStatus } from './backup/restore/index.ts';
export type { PeerApi } from './peer_app.ts';
export type { TallyReportSpec } from './reports/tally_report.ts';
export type { BallotCountReportSpec } from './reports/ballot_count_report.ts';
export type {
  TallyReportWarning,
  BallotCountReportWarning,
} from './reports/warnings.ts';
export type { NetworkConnectionStatus } from './client_app.ts';
export * from './types.ts';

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
