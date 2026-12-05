// @coverage-defer-file
import { useDevDockRouter } from '@votingworks/dev-dock-backend';
import express from 'express';
import { CITIZEN_E351_PRINTER_CONFIG } from '@votingworks/printing';
import { BaseLogger, Logger, LogSource } from '@votingworks/logging';
import { startCpuMetricsLogging } from '@votingworks/backend';
import { buildLocalApp } from './app.ts';
import { PORT } from './globals.ts';
import type { LocalAppContext } from './types.ts';
import { getUserRole } from './auth.ts';
import { BarcodeScannerClient } from './barcode_scanner/client.ts';

/**
 * Starts the server.
 */
export function start(context: LocalAppContext): void {
  const baseLogger = new BaseLogger(LogSource.VxPollBookBackend);
  const logger = Logger.from(baseLogger, () =>
    getUserRole(context.auth, context.workspace)
  );

  const barcodeScannerClient = new BarcodeScannerClient(logger);
  void barcodeScannerClient.listen();

  const app = buildLocalApp({
    context,
    logger,
    barcodeScannerClient,
  });

  useDevDockRouter(app, express, {
    printerConfig: CITIZEN_E351_PRINTER_CONFIG,
  });

  startCpuMetricsLogging(baseLogger);

  app.listen(PORT, () => {
    // oxlint-disable-next-line no-console
    console.log(`VxPollBook backend running at http://localhost:${PORT}/`);
  });
}
