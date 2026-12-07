import express, { type Application } from 'express';
import {
  BaseLogger,
  LogEventId,
  LogSource,
  Logger,
} from '@votingworks/logging';
import { DippedSmartCardAuth, MockFileCard } from '@votingworks/auth';
import { JavaCard } from '@votingworks/auth/java-card';
import type { Server } from 'node:http';
import {
  BooleanEnvironmentVariableName,
  isFeatureFlagEnabled,
  isIntegrationTest,
} from '@votingworks/utils';
import { type UsbDrive, detectUsbDriveFromEnv } from '@votingworks/usb-drive';
import { detectDevices, startCpuMetricsLogging } from '@votingworks/backend';
import { useDevDockRouter } from '@votingworks/dev-dock-backend';
import { getScanWorkspace, PORT } from './globals.ts';
import { createBatchScannerStateMachine } from './scanner.ts';
import type { MockBatchScanner } from './mock_batch_scanner.ts';
import { createWorkspace, type Workspace } from './util/workspace.ts';
import { buildCentralScannerApp } from './app.ts';
import { getUserRole } from './util/auth.ts';
import { isCentralScanNetworkingEnabled } from './networking_config.ts';
import { startScannerNetworking } from './networking.ts';
import { startCvrSync } from './cvr_sync.ts';
import { createBatchScanner } from './create_batch_scanner.ts';

export interface StartOptions {
  port: number | string;
  usbDrive: UsbDrive;
  app: Application;
  logger: BaseLogger;
  workspace: Workspace;
}

/**
 * Starts the server with all the default options.
 */
// @coverage-defer
export function start({
  // @coverage-defer
  port = PORT,
  usbDrive,
  app,
  // @coverage-defer
  logger: baseLogger = new BaseLogger(LogSource.VxCentralScanService),
  workspace,
}: Partial<StartOptions> = {}): Server {
  const stopDetectingDevices = detectDevices({ logger: baseLogger });
  let resolvedWorkspace = workspace;
  // @coverage-exclude
  if (!resolvedWorkspace) {
    const workspacePath = getScanWorkspace();
    if (!workspacePath) {
      baseLogger.log(LogEventId.WorkspaceConfigurationMessage, 'system', {
        message:
          'workspace path could not be determined; pass a workspace or run with SCAN_WORKSPACE',
        disposition: 'failure',
      });
      throw new Error(
        'workspace path could not be determined; pass a workspace or run with SCAN_WORKSPACE'
      );
    }
    resolvedWorkspace = createWorkspace(workspacePath, baseLogger);
  }

  // Clear any cached data
  resolvedWorkspace.clearUploads();
  const discardedBatches = resolvedWorkspace.cleanupIncompleteBatches();
  if (discardedBatches.batchCount > 0) {
    baseLogger.log(LogEventId.IncompleteBatchesDiscarded, 'system', {
      message: `Discarded ${discardedBatches.batchCount} incomplete batch(es) containing ${discardedBatches.sheetCount} sheet(s) left over when the application stopped.`,
      batchCount: discardedBatches.batchCount,
      sheetCount: discardedBatches.sheetCount,
      disposition: 'success',
    });
  }

  const sheetCount = resolvedWorkspace.store.getBallotsCounted();
  if (sheetCount > 0) {
    baseLogger.log(LogEventId.DataCheckOnStartup, 'system', {
      message:
        'Scanned ballot data is present in the database at machine startup.',
      sheetCount,
    });
  } else {
    baseLogger.log(LogEventId.DataCheckOnStartup, 'system', {
      message:
        'No scanned ballot data is present in the database at machine startup.',
      sheetCount,
    });
  }

  let resolvedApp = app;
  let mockBatchScanner: MockBatchScanner | undefined;
  // @coverage-exclude
  if (!resolvedApp) {
    const auth = new DippedSmartCardAuth({
      card:
        isFeatureFlagEnabled(BooleanEnvironmentVariableName.USE_MOCK_CARDS) ||
        isIntegrationTest()
          ? new MockFileCard()
          : new JavaCard(),
      config: {
        allowElectionManagersToAccessUnconfiguredMachines: true,
      },
      logger: baseLogger,
    });

    const logger = Logger.from(baseLogger, () =>
      getUserRole(auth, resolvedWorkspace)
    );

    const createdBatchScanner = createBatchScanner({ logger });
    const { scanner } = createdBatchScanner;
    mockBatchScanner = createdBatchScanner.mockBatchScanner;

    const machine = createBatchScannerStateMachine({
      scanner,
      workspace: resolvedWorkspace,
      logger,
    });

    const resolvedUsbDrive = usbDrive ?? detectUsbDriveFromEnv({ logger });

    resolvedApp = buildCentralScannerApp({
      auth,
      scanner,
      machine,
      logger,
      usbDrive: resolvedUsbDrive,
      workspace: resolvedWorkspace,
    });
  }

  const stopNetworkingLoops: Array<() => void> = [];
  if (isCentralScanNetworkingEnabled()) {
    stopNetworkingLoops.push(
      startScannerNetworking({
        logger: baseLogger,
        store: resolvedWorkspace.store,
      }),
      startCvrSync({
        logger: baseLogger,
        store: resolvedWorkspace.store,
      })
    );
  }

  useDevDockRouter(resolvedApp, express, {
    mockBatchScanner,
  });

  // Start periodic CPU metrics logging
  startCpuMetricsLogging(baseLogger);

  const server = resolvedApp.listen(port, () => {
    baseLogger.log(LogEventId.ApplicationStartup, 'system', {
      message: `Scan Service running at http://localhost:${port}/`,
      disposition: 'success',
    });

    baseLogger.log(LogEventId.WorkspaceConfigurationMessage, 'system', {
      message: `Scanning ballots into ${resolvedWorkspace.ballotImagesPath}`,
    });
  });
  server.on('close', () => {
    stopDetectingDevices();
    for (const stop of stopNetworkingLoops) stop();
  });
  return server;
}
