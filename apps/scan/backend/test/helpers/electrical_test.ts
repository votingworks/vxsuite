/* oxlint-disable no-empty-pattern */
import { CardReaderErrorTracker } from '@votingworks/backend';
import { TaskController } from '@votingworks/backend/hwta';
import type { DateTime } from 'luxon';
import { type Mocked, test, vi } from 'vitest';
import type { Card } from '@votingworks/auth';
import type {
  ScanningMode,
  ServerContext,
} from '../../src/electrical_testing/context.ts';
import { ScanningSession } from '../../src/electrical_testing/analysis/scan.ts';
import type { SimpleScannerClient } from '../../src/electrical_testing/simple_scanner_client.ts';
import { type AppContext, withApp } from './scanner_helpers.ts';

function createMockSimpleScannerClient(): Mocked<SimpleScannerClient> {
  return {
    isConnected: vi.fn().mockReturnValue(false),
    connect: vi.fn(),
    disconnect: vi.fn(),
    enableScanning: vi.fn(),
    disableScanning: vi.fn(),
    ejectPaper: vi.fn().mockResolvedValue(false),
    ejectAndRescanPaperIfPresent: vi.fn().mockResolvedValue(false),
    isFrontSensorCovered: vi.fn().mockResolvedValue(false),
  };
}

function createMockCard(): Mocked<Card> {
  return {
    disconnect: vi.fn(),
    getCardStatus: vi.fn().mockResolvedValue({ status: 'no_card' }),
    checkPin: vi.fn(),
    program: vi.fn(),
    unprogram: vi.fn(),
    readData: vi.fn(),
    writeData: vi.fn(),
    clearData: vi.fn(),
  };
}

export const electricalTest = test.extend<{
  mainAppContext: AppContext;
  electricalAppContext: ServerContext;
  mockSimpleScannerClient: Mocked<SimpleScannerClient>;
  cardTask: TaskController<void, string>;
  printerTask: TaskController<{ lastPrintedAt?: DateTime }, string>;
  scannerTask: TaskController<
    { mode: ScanningMode; session: ScanningSession },
    string
  >;
  usbDriveTask: TaskController<void, string>;
  mockCard: Mocked<Card>;
}>({
  mainAppContext: async ({}, use) => {
    await withApp(async (context) => {
      await use(context);
    });
  },

  electricalAppContext: async (
    {
      mainAppContext: appContext,
      cardTask,
      mockSimpleScannerClient,
      printerTask,
      scannerTask,
      usbDriveTask,
      mockCard,
    },
    use
  ) => {
    const testingContext: ServerContext = {
      card: mockCard,
      cardReaderErrorTracker: new CardReaderErrorTracker(),
      cardTask,
      logger: appContext.logger,
      printer: appContext.mockFujitsuPrinterHandler.printer,
      printerTask,
      usbDrive: appContext.mockUsbDrive.usbDrive,
      scannerClient: mockSimpleScannerClient,
      scannerTask,
      usbDriveTask,
      workspace: appContext.workspace,
    };

    await use(testingContext);
  },

  mockSimpleScannerClient: async ({}, use) => {
    const scannerClient = createMockSimpleScannerClient();
    await use(scannerClient);
  },

  cardTask: async ({}, use) => {
    await use(TaskController.started());
  },

  printerTask: async ({}, use) => {
    await use(TaskController.started({ lastPrintedAt: undefined }));
  },

  scannerTask: async ({}, use) => {
    await use(
      TaskController.started({
        mode: 'shoe-shine',
        session: new ScanningSession(),
      })
    );
  },

  usbDriveTask: async ({}, use) => {
    await use(TaskController.started());
  },

  mockCard: ({}, use) => use(createMockCard()),
});
