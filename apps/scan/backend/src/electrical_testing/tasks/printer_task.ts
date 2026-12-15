import {
  electricalTestingErrorMessage,
  runPeriodicTask,
} from '@votingworks/backend/hwta';
import { extractErrorMessage } from '@votingworks/basics';
import { PAGE_DOTS_WIDTH } from '@votingworks/fujitsu-thermal-printer';
import type { RgbaImageData } from '@votingworks/types';
import { createCanvas } from 'canvas';
import { DateTime } from 'luxon';
import { inspect } from 'node:util';
import type { ServerContext } from '../context.ts';

export const PRINTER_POLL_INTERVAL_MS = 1_000;
export const PRINT_INTERVAL_SECONDS = 5 * 60;

function createPrinterTestImage(): RgbaImageData {
  const canvas = createCanvas(PAGE_DOTS_WIDTH, 50);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#000';
  ctx.font = '20px Arial';
  ctx.fillText('Testing printer', 25, 25);

  return ctx.getImageData(0, 0, canvas.width, canvas.height) as RgbaImageData;
}

export function runPrinterTask({
  logger,
  printer,
  printerTask,
  workspace,
}: ServerContext): Promise<void> {
  const printerTestImage = createPrinterTestImage();

  function setStatusMessage(message: string) {
    workspace.store.setElectricalTestingStatusMessage('printer', message);
  }

  return runPeriodicTask({
    name: 'Printer loop',
    task: printerTask,
    intervalMs: PRINTER_POLL_INTERVAL_MS,
    logger,
    async step() {
      // `getStatus` connects to the printer, so it must precede `print`.
      const printerStatus = await printer.getStatus();
      const { lastPrintedAt } = printerTask.getState();

      if (printerStatus.state !== 'idle') {
        setStatusMessage(
          `Printer is in an unexpected state: ${inspect(printerStatus)}`
        );
        return;
      }

      if (
        lastPrintedAt &&
        DateTime.now().diff(lastPrintedAt).as('seconds') <=
          PRINT_INTERVAL_SECONDS
      ) {
        return;
      }

      setStatusMessage('Printing…');
      const result = await printer.printImageData(printerTestImage);
      if (result.isOk()) {
        printerTask.setState({ lastPrintedAt: DateTime.now() });
        setStatusMessage('Success');
      } else {
        setStatusMessage(electricalTestingErrorMessage(result.err()));
      }
    },
    onError: (error) =>
      setStatusMessage(`Error while printing: ${extractErrorMessage(error)}`),
  });
}
