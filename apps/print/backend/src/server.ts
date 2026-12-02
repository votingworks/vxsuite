import express from 'express';
import { type BaseLogger, Logger, LogEventId } from '@votingworks/logging';
import type { DippedSmartCardAuthApi } from '@votingworks/auth';
import { detectUsbDriveFromEnv } from '@votingworks/usb-drive';
import { useDevDockRouter } from '@votingworks/dev-dock-backend';
import { detectPrinter, HP_4001_PRINTER_CONFIG } from '@votingworks/printing';
import { detectDevices, startCpuMetricsLogging } from '@votingworks/backend';
import { buildApp } from './app.ts';
import { PORT } from './globals.ts';
import type { Workspace } from './util/workspace.ts';
import { getDefaultAuth, getUserRole } from './util/auth.ts';
import type { AppContext } from './context.ts';

export interface StartOptions {
  auth?: DippedSmartCardAuthApi;
  baseLogger: BaseLogger;
  workspace: Workspace;
}

/**
 * Starts the server.
 */
export function start({ auth, baseLogger, workspace }: StartOptions): void {
  const stopDetectingDevices = detectDevices({ logger: baseLogger });
  // @coverage-exclude
  const resolvedAuth = auth ?? getDefaultAuth(baseLogger);
  const logger = Logger.from(
    baseLogger,
    /* @coverage-exclude */ () => getUserRole(resolvedAuth, workspace)
  );
  const usbDrive = detectUsbDriveFromEnv({ logger });
  const printer = detectPrinter(logger);

  const context: AppContext = {
    auth: resolvedAuth,
    logger,
    usbDrive,
    workspace,
    printer,
  };

  const ballotPrintCount = workspace.store.getTotalBallotPrintCount();
  baseLogger.log(LogEventId.DataCheckOnStartup, 'system', {
    message:
      ballotPrintCount > 0
        ? 'Ballot print counts are present in the database on machine startup.'
        : 'No ballot print counts are present in the database on machine startup.',
    ballotPrintCount,
  });

  const app = buildApp(context);

  useDevDockRouter(app, express, { printerConfig: HP_4001_PRINTER_CONFIG });

  startCpuMetricsLogging(baseLogger);

  const server = app.listen(PORT, () => {
    void baseLogger.log(LogEventId.ApplicationStartup, 'system', {
      message: `VxPrint backend running at http://localhost:${PORT}/`,
      disposition: 'success',
    });
  });
  server.on('close', stopDetectingDevices);
}
