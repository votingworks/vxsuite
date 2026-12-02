import express from 'express';
import type { Server } from 'node:http';
import type { InsertedSmartCardAuthApi } from '@votingworks/auth';
import { LogEventId, type BaseLogger, Logger } from '@votingworks/logging';
import { detectUsbDriveFromEnv } from '@votingworks/usb-drive';
import {
  detectDevices,
  getNodeEnv,
  startCpuMetricsLogging,
} from '@votingworks/backend';
import { detectPrinter, HP_4001_PRINTER_CONFIG } from '@votingworks/printing';
import { useDevDockRouter } from '@votingworks/dev-dock-backend';
import {
  BooleanEnvironmentVariableName,
  isFeatureFlagEnabled,
  isIntegrationTest,
} from '@votingworks/utils';
import { buildApp, buildApi, type Context } from './app.ts';
import type { Workspace } from './util/workspace.ts';
import { getDefaultAuth, getUserRole } from './util/auth.ts';
import { BarcodeClient } from './barcodes/index.ts';
import { MockBarcodeClient } from './barcodes/mock_client.ts';
import {
  getMockPatInputConnected,
  setMockPatInputConnected,
} from './util/mock_pat_input.ts';
import { getMockAudioPlayer, newAudioPlayer } from './audio/player.ts';
import {
  getMockAccessibleControllerConnected,
  setMockAccessibleControllerConnected,
} from './util/mock_accessible_controller.ts';

export interface StartOptions {
  auth?: InsertedSmartCardAuthApi;
  baseLogger: BaseLogger;
  port: number | string;
  workspace: Workspace;
}

/**
 * Starts the server with all the default options.
 */
export async function start({
  auth,
  baseLogger,
  port,
  workspace,
}: StartOptions): Promise<Server> {
  const stopDetectingDevices = detectDevices({ logger: baseLogger });
  // @coverage-exclude
  const resolvedAuth = auth ?? getDefaultAuth(baseLogger).auth;

  const logger = Logger.from(baseLogger, () =>
    // @coverage-exclude
    getUserRole(resolvedAuth, workspace)
  );
  const usbDrive = detectUsbDriveFromEnv({ logger });
  const printer = detectPrinter(logger);

  // Skip creating real barcode client when mock barcode is enabled
  const useMockBarcode = isFeatureFlagEnabled(
    BooleanEnvironmentVariableName.USE_MOCK_BARCODE_READER
  );
  // @coverage-exclude
  const barcodeClient = useMockBarcode
    ? new MockBarcodeClient()
    : new BarcodeClient(baseLogger);

  const audioPlayer = isIntegrationTest()
    ? // @coverage-exclude
      getMockAudioPlayer()
    : await newAudioPlayer({ logger });

  const context: Context = {
    audioPlayer,
    auth: resolvedAuth,
    barcodeClient,
    logger,
    workspace,
    usbDrive,
    printer,
  };
  const api = buildApi(context);
  const app = buildApp(context, api);

  // @coverage-exclude: internal dev use only
  useDevDockRouter(app, express, {
    printerConfig: HP_4001_PRINTER_CONFIG,
    getBarcodeConnected: () => Boolean(barcodeClient?.getConnectionStatus?.()),
    setBarcodeConnected: (connected: boolean) => {
      if (barcodeClient instanceof MockBarcodeClient) {
        barcodeClient.setConnected(connected);
      }
    },
    emitBarcodeScan: (payload: string) => {
      if (barcodeClient instanceof MockBarcodeClient) {
        barcodeClient.emitScan(new TextEncoder().encode(payload));
      }
    },
    getAccessibleControllerConnected: () =>
      getMockAccessibleControllerConnected(),
    setAccessibleControllerConnected: (connected: boolean) =>
      setMockAccessibleControllerConnected(connected),
    getPatInputConnected: () => getMockPatInputConnected(),
    setPatInputConnected: (connected: boolean) =>
      setMockPatInputConnected(connected),
    quickConfigure: {
      unconfigure: () => api.methods().unconfigureMachine(),
      configure: async () => {
        (await api.methods().configureElectionPackageFromUsb()).unsafeUnwrap();
      },
    },
  });

  // Start periodic CPU metrics logging
  startCpuMetricsLogging(logger);

  const server = app.listen(
    port,
    // @coverage-exclude
    () => {
      logger.log(LogEventId.ApplicationStartup, 'system', {
        message: `VxMark backend running at http://localhost:${port}/`,
        disposition: 'success',
      });

      if (getNodeEnv() === 'production') {
        // Play startup chime after a slight delay to allow kiosk-browser to
        // spin up first:
        setTimeout(() => void audioPlayer?.play('chime'), 2 * 1000);
      }
    }
  );
  server.on('close', stopDetectingDevices);

  return server;
}
