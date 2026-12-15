import { fileURLToPath } from 'node:url';
import {
  BaseLogger,
  LogSource,
  LogEventId,
  Logger,
} from '@votingworks/logging';
import {
  BarcodeReaderErrorTracker,
  CardReaderErrorTracker,
  ExternalPrinterErrorTracker,
  handleUncaughtExceptions,
  loadEnvVarsFromDotenvFiles,
} from '@votingworks/backend';
import { TaskController } from '@votingworks/backend/hwta';
import { detectUsbDriveFromEnv } from '@votingworks/usb-drive';
import { detectPrinter } from '@votingworks/printing';
import {
  BooleanEnvironmentVariableName,
  isFeatureFlagEnabled,
} from '@votingworks/utils';
import * as server from './server.ts';
import { getMarkWorkspace, PORT } from './globals.ts';
import { createWorkspace, type Workspace } from './util/workspace.ts';
import { startElectricalTestingServer } from './electrical_testing/server.ts';
import { getDefaultAuth, getUserRole } from './util/auth.ts';
import { BarcodeClient } from './barcodes/index.ts';
import { MockBarcodeClient } from './barcodes/mock_client.ts';
import { newAudioPlayer } from './audio/player.ts';

export type { Api } from './app.ts';
export type {
  BarcodeActivationMode,
  BarcodePrintRequest,
} from './barcodes/activation_mode.ts';
export type { PrintCalibration } from '@votingworks/hmpb';
export type {
  ElectricalTestingApi,
  BarcodeStatus,
} from './electrical_testing/app.ts';
export * from './types.ts';

loadEnvVarsFromDotenvFiles();

const baseLogger = new BaseLogger(LogSource.VxMarkBackend);

function resolveWorkspace(): Workspace {
  const workspacePath = getMarkWorkspace();
  if (!workspacePath) {
    baseLogger.log(LogEventId.WorkspaceConfigurationMessage, 'system', {
      message:
        'workspace path could not be determined; pass a workspace or run with MARK_WORKSPACE',
      disposition: 'failure',
    });
    throw new Error(
      'workspace path could not be determined; pass a workspace or run with MARK_WORKSPACE'
    );
  }
  return createWorkspace(workspacePath, baseLogger);
}

async function main(): Promise<number> {
  handleUncaughtExceptions(baseLogger);

  const workspace = resolveWorkspace();

  // [TODO] Most of the environment initialization in this block is duplicated
  // in server.ts - worth consolidating.
  if (
    isFeatureFlagEnabled(
      BooleanEnvironmentVariableName.ENABLE_HARDWARE_TEST_APP
    )
  ) {
    const { auth, card } = getDefaultAuth(baseLogger);
    const logger = Logger.from(baseLogger, () => getUserRole(auth, workspace));
    const usbDrive = detectUsbDriveFromEnv({ logger });
    const printer = detectPrinter(logger);
    const useMockBarcode = isFeatureFlagEnabled(
      BooleanEnvironmentVariableName.USE_MOCK_BARCODE_READER
    );
    const barcodeClient = useMockBarcode
      ? new MockBarcodeClient()
      : new BarcodeClient(baseLogger);

    const audioPlayer = await newAudioPlayer({ logger });

    startElectricalTestingServer({
      audioPlayer,
      card,
      barcodeReaderErrorTracker: new BarcodeReaderErrorTracker(),
      cardReaderErrorTracker: new CardReaderErrorTracker(),
      externalPrinterErrorTracker: new ExternalPrinterErrorTracker(),
      cardTask: TaskController.started(),
      usbDriveTask: TaskController.started(),
      printerTask: TaskController.started(),
      usbDrive,
      logger,
      workspace,
      printer,
      barcodeClient,
    });
    return 0;
  }

  await server.start({ port: PORT, baseLogger, workspace });
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error) => {
      void baseLogger.log(LogEventId.ApplicationStartup, 'system', {
        message: `Error in starting VxMark backend: ${(error as Error).stack}`,
        disposition: 'failure',
      });
      process.exitCode = 1;
    });
}
