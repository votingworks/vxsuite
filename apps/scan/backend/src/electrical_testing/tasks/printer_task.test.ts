import { afterEach, beforeEach, expect, vi } from 'vitest';
import { test } from '../../../test/helpers/test.ts';
import {
  PRINT_INTERVAL_SECONDS,
  PRINTER_POLL_INTERVAL_MS,
  runPrinterTask,
} from './printer_task.ts';

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

test.electrical(
  'prints once per print interval',
  async ({ electricalAppContext, mainAppContext }) => {
    const printSpy = vi.spyOn(electricalAppContext.printer, 'printImageData');
    const loopPromise = runPrinterTask(electricalAppContext);

    await vi.waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(
        mainAppContext.workspace.store.getElectricalTestingStatusMessages()
      ).toContainEqual(
        expect.objectContaining({
          component: 'printer',
          statusMessage: 'Success',
        })
      )
    );

    await vi.advanceTimersByTimeAsync(PRINTER_POLL_INTERVAL_MS * 3);
    expect(printSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(PRINT_INTERVAL_SECONDS * 1000);
    await vi.waitFor(() => expect(printSpy).toHaveBeenCalledTimes(2));

    electricalAppContext.printerTask.stop();
    await loopPromise;
  }
);

test.electrical(
  'reports an unexpected printer state without printing',
  async ({ electricalAppContext, mainAppContext }) => {
    mainAppContext.mockFujitsuPrinterHandler.setStatus({
      state: 'no-paper',
    });
    const printSpy = vi.spyOn(electricalAppContext.printer, 'printImageData');
    const loopPromise = runPrinterTask(electricalAppContext);

    await vi.waitFor(() =>
      expect(
        mainAppContext.workspace.store.getElectricalTestingStatusMessages()
      ).toContainEqual(
        expect.objectContaining({
          component: 'printer',
          statusMessage: expect.stringContaining('unexpected state'),
        })
      )
    );
    expect(printSpy).not.toHaveBeenCalled();

    electricalAppContext.printerTask.stop();
    await loopPromise;
  }
);

test.electrical(
  'reports errors thrown while printing',
  async ({ electricalAppContext, mainAppContext }) => {
    vi.spyOn(electricalAppContext.printer, 'getStatus').mockRejectedValue(
      new Error('printer disconnected')
    );
    const loopPromise = runPrinterTask(electricalAppContext);

    await vi.waitFor(() =>
      expect(
        mainAppContext.workspace.store.getElectricalTestingStatusMessages()
      ).toContainEqual(
        expect.objectContaining({
          component: 'printer',
          statusMessage: 'Error while printing: printer disconnected',
        })
      )
    );

    electricalAppContext.printerTask.stop();
    await loopPromise;
  }
);
