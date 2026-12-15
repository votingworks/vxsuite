import { fileURLToPath } from 'node:url';
import { assert } from '@votingworks/basics';
import {
  BaseLogger,
  LogEventId,
  Logger,
  LogSource,
} from '@votingworks/logging';
import { detectUsbDriveFromEnv } from '@votingworks/usb-drive';
import { InsertedSmartCardAuth, MockFileCard } from '@votingworks/auth';
import { JavaCard } from '@votingworks/auth/java-card';
import {
  BooleanEnvironmentVariableName,
  isFeatureFlagEnabled,
  isIntegrationTest,
} from '@votingworks/utils';
import {
  CardReaderErrorTracker,
  handleUncaughtExceptions,
  loadEnvVarsFromDotenvFiles,
} from '@votingworks/backend';
import { TaskController } from '@votingworks/backend/hwta';
import { getFujitsuThermalPrinter } from '@votingworks/fujitsu-thermal-printer';
import { getMockAudioPlayer } from './audio/audio.ts';
import * as server from './server.ts';
import { startElectricalTestingServer } from './electrical_testing/server.ts';
import { getUserRole } from './util/auth.ts';
import { createSimpleScannerClient } from './electrical_testing/simple_scanner_client.ts';
import { ScanningSession } from './electrical_testing/analysis/scan.ts';
import { resolveWorkspace } from './util/workspace.ts';

export type { Api } from './app.ts';
export type * as HWTA from './electrical_testing/exports.ts';
export type { OpenPollsResult } from './polls.ts';
export type { SoundName } from './audio/audio.ts';
export * from './types.ts';
export type { StatusUpdate } from './status_updates.ts';

loadEnvVarsFromDotenvFiles();

const baseLogger = new BaseLogger(LogSource.VxScanBackend);

async function main(): Promise<number> {
  handleUncaughtExceptions(baseLogger);

  const card =
    isFeatureFlagEnabled(BooleanEnvironmentVariableName.USE_MOCK_CARDS) ||
    isIntegrationTest()
      ? new MockFileCard()
      : new JavaCard();
  const auth = new InsertedSmartCardAuth({
    card,
    config: {},
    logger: baseLogger,
  });
  const workspace = resolveWorkspace(baseLogger);
  const logger = Logger.from(baseLogger, () => getUserRole(auth, workspace));
  const usbDrive = detectUsbDriveFromEnv({ logger });
  const printer = getFujitsuThermalPrinter(logger);

  if (
    isFeatureFlagEnabled(
      BooleanEnvironmentVariableName.ENABLE_HARDWARE_TEST_APP
    )
  ) {
    await startElectricalTestingServer({
      card,
      cardReaderErrorTracker: new CardReaderErrorTracker(),
      cardTask: TaskController.started(),
      usbDriveTask: TaskController.started(),
      printerTask: TaskController.started({ lastPrintedAt: undefined }),
      scannerTask: TaskController.started({
        mode: 'shoe-shine',
        session: new ScanningSession(),
      }),
      logger,
      printer,
      scannerClient: createSimpleScannerClient(),
      usbDrive,
      workspace,
    });
    return 0;
  }

  // PulseAudio is unavailable in integration test environments, so pass a
  // no-op audio player rather than letting the server try to detect the card.
  const audioPlayer = isIntegrationTest() ? getMockAudioPlayer() : undefined;

  await server.start({
    auth,
    workspace,
    usbDrive,
    printer,
    logger,
    audioPlayer,
  });
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      assert(error instanceof Error);
      baseLogger.log(LogEventId.ApplicationStartup, 'system', {
        message: `Error in starting VxScan backend: ${error.stack}`,
        disposition: 'failure',
      });
      process.exitCode = 1;
    });
}
