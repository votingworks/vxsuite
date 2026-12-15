import { fileURLToPath } from 'node:url';
import {
  CardReaderErrorTracker,
  handleUncaughtExceptions,
  loadEnvVarsFromDotenvFiles,
} from '@votingworks/backend';
import { TaskController } from '@votingworks/backend/hwta';
import {
  BaseLogger,
  LogEventId,
  Logger,
  LogSource,
} from '@votingworks/logging';
import { detectUsbDriveFromEnv } from '@votingworks/usb-drive';
import {
  BooleanEnvironmentVariableName,
  isFeatureFlagEnabled,
} from '@votingworks/utils';
import { startElectricalTestingServer } from './electrical_testing/server.ts';
import { getMarkScanWorkspace, PORT } from './globals.ts';
import * as server from './server.ts';
import { getDefaultAuth, getUserRole } from './util/auth.ts';
import { createWorkspace, type Workspace } from './util/workspace.ts';

export type { Api, MockPaperHandlerStatus } from './app.ts';
export * from './custom-paper-handler/index.ts';
export type { ElectricalTestingApi } from './electrical_testing/app.ts';
export * from './types.ts';

loadEnvVarsFromDotenvFiles();

const baseLogger = new BaseLogger(LogSource.VxMarkScanBackend);

function resolveWorkspace(): Workspace {
  const workspacePath = getMarkScanWorkspace();
  if (!workspacePath) {
    baseLogger.log(LogEventId.WorkspaceConfigurationMessage, 'system', {
      message:
        'workspace path could not be determined; pass a workspace or run with MARK_SCAN_WORKSPACE',
      disposition: 'failure',
    });
    throw new Error(
      'workspace path could not be determined; pass a workspace or run with MARK_SCAN_WORKSPACE'
    );
  }
  return createWorkspace(workspacePath, baseLogger);
}

async function main(): Promise<number> {
  handleUncaughtExceptions(baseLogger);

  const workspace = resolveWorkspace();

  if (
    isFeatureFlagEnabled(
      BooleanEnvironmentVariableName.ENABLE_HARDWARE_TEST_APP
    )
  ) {
    const { auth, card } = getDefaultAuth(baseLogger);
    const logger = Logger.from(baseLogger, () => getUserRole(auth, workspace));
    const usbDrive = detectUsbDriveFromEnv({ logger });
    startElectricalTestingServer({
      card,
      cardReaderErrorTracker: new CardReaderErrorTracker(),
      cardTask: TaskController.started(),
      paperHandlerTask: TaskController.started(),
      usbDriveTask: TaskController.started(),
      usbDrive,
      logger,
      workspace,
    });
    return 0;
  }

  await server.start({ port: PORT, logger: baseLogger, workspace });
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main()
    .catch((error) => {
      baseLogger.log(LogEventId.ApplicationStartup, 'system', {
        message: `Error in starting VxMarkScan backend: ${
          (error as Error).stack
        }`,
        disposition: 'failure',
      });
      return 1;
    })
    .then((code) => {
      process.exitCode = code;
    });
}
