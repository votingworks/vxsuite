import React from 'react';
import {
  electricalTestingErrorMessage,
  runPeriodicTask,
} from '@votingworks/backend/hwta';
import { extractErrorMessage } from '@votingworks/basics';
import { renderToPdf } from '@votingworks/printing';
import type { ServerContext } from './context.ts';
import { getMachineConfig } from '../machine_config.ts';
import { TestPrintPage } from './test_print_page.tsx';

const PRINTER_TEST_INTERVAL_SECONDS = 10 * 60;
const PRINTER_POLL_INTERVAL_MS = 10_000;

/**
 * Sends a single test print to the printer.
 * Returns success or error message.
 */
export async function sendTestPrint(
  printer: ServerContext['printer']
): Promise<{ success: boolean; message: string }> {
  try {
    const printerStatus = await printer.status();
    if (!printerStatus.connected) {
      return { success: false, message: 'Printer not connected' };
    }

    const timestamp = new Date();
    const { machineId } = getMachineConfig();

    const document = React.createElement(TestPrintPage, {
      timestamp,
      machineId,
    });

    const pdfResult = await renderToPdf({ document });
    if (pdfResult.isErr()) {
      return {
        success: false,
        message: `Failed to render test page: ${pdfResult.err()}`,
      };
    }

    await printer.print({ data: pdfResult.ok() });

    return { success: true, message: 'Test print sent successfully' };
  } catch (error) {
    return {
      success: false,
      message: `Print failed: ${extractErrorMessage(error)}`,
    };
  }
}

export function runPrinterTestTask({
  printer,
  printerTask,
  externalPrinterErrorTracker,
  logger,
  workspace,
}: ServerContext): Promise<void> {
  function setStatusMessage(message: string) {
    workspace.store.setElectricalTestingStatusMessage('printer', message);
  }

  let lastPrintTime = 0;

  return runPeriodicTask({
    name: 'Printer test loop',
    task: printerTask,
    intervalMs: PRINTER_POLL_INTERVAL_MS,
    logger,
    async step() {
      externalPrinterErrorTracker.update({
        connected: (await printer.status()).connected,
      });

      const now = Date.now();
      if ((now - lastPrintTime) / 1000 < PRINTER_TEST_INTERVAL_SECONDS) {
        return;
      }

      const result = await sendTestPrint(printer);
      if (result.success) {
        lastPrintTime = now;
      }
      setStatusMessage(result.message);
    },
    onError(error) {
      externalPrinterErrorTracker.update({ connected: false });
      setStatusMessage(electricalTestingErrorMessage(error));
    },
  });
}
