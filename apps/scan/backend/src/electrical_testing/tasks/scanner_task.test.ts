import { createGrayImageData } from '@votingworks/image-utils';
import type { GrayImageData, SheetOf } from '@votingworks/types';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import {
  BooleanEnvironmentVariableName,
  getFeatureFlagMock,
} from '@votingworks/utils';
import { test } from '../../../test/helpers/test.ts';
import {
  DELAY_AFTER_ACCEPT_MS,
  DELAY_AFTER_SCANNER_ERROR_MS,
  runScannerTask,
} from './scanner_task.ts';

const mockFeatureFlagger = getFeatureFlagMock();

function mockScanImages(): SheetOf<GrayImageData> {
  return [createGrayImageData(1, 1), createGrayImageData(1, 1)];
}

vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag) => mockFeatureFlagger.isEnabled(flag),
}));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  mockFeatureFlagger.resetFeatureFlags();
  mockFeatureFlagger.enableFeatureFlag(
    BooleanEnvironmentVariableName.ENABLE_HARDWARE_TEST_APP
  );
  mockFeatureFlagger.enableFeatureFlag(
    BooleanEnvironmentVariableName.ENABLE_HARDWARE_TEST_APP_INTERNAL_FUNCTIONS
  );
});

afterEach(() => {
  vi.useRealTimers();
});

test.electrical(
  'scanner task does not connect to the scanner when aborted',
  async ({ electricalAppContext, mockSimpleScannerClient }) => {
    // don't enter the main loop
    electricalAppContext.scannerTask.stop();

    await runScannerTask(electricalAppContext);

    expect(mockSimpleScannerClient.connect).not.toHaveBeenCalled();
    expect(
      mockSimpleScannerClient.ejectAndRescanPaperIfPresent
    ).not.toHaveBeenCalled();
    expect(mockSimpleScannerClient.disconnect).not.toHaveBeenCalled();
  }
);

test.electrical(
  'scanner task ejects paper to re-scan after a scan completes',
  async ({ mainAppContext, electricalAppContext, mockSimpleScannerClient }) => {
    mainAppContext.mockUsbDrive.insertUsbDrive({});
    mainAppContext.mockUsbDrive.usbDrive.status.reset();

    const loopPromise = runScannerTask(electricalAppContext);
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.connect).toHaveBeenCalled();
    });
    const [onScannerEvent] = mockSimpleScannerClient.connect.mock.calls[0]!;

    onScannerEvent({
      event: 'scanComplete',
      images: mockScanImages(),
    });

    // Wait long enough that we eject the paper.
    await vi.advanceTimersByTimeAsync(DELAY_AFTER_ACCEPT_MS);

    await vi.waitFor(() => {
      expect(
        mockSimpleScannerClient.ejectAndRescanPaperIfPresent
      ).toHaveBeenCalledTimes(2);
    });

    // Exit the loop.
    electricalAppContext.scannerTask.stop();

    await loopPromise;
  }
);

test.electrical(
  'scanner task reconnects after a scanner error',
  async ({ electricalAppContext, mockSimpleScannerClient }) => {
    vi.useFakeTimers({
      shouldAdvanceTime: true,
    });
    const loopPromise = runScannerTask(electricalAppContext);
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.connect).toHaveBeenCalled();
    });

    mockSimpleScannerClient.isConnected.mockReturnValue(true);

    const [onScannerEvent] = mockSimpleScannerClient.connect.mock.calls[0]!;

    onScannerEvent({
      event: 'error',
      code: 'scanFailed',
    });

    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.disconnect).toHaveBeenCalled();
    });

    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.connect).toHaveBeenCalled();
    });

    // Exit the loop.
    electricalAppContext.scannerTask.stop();

    await loopPromise;
  }
);

test.electrical(
  'scanner task sets status message after successful eject',
  async ({ electricalAppContext, mockSimpleScannerClient }) => {
    mockSimpleScannerClient.ejectAndRescanPaperIfPresent.mockResolvedValue(
      true
    );

    const loopPromise = runScannerTask(electricalAppContext);
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.connect).toHaveBeenCalled();
    });
    const [onScannerEvent] = mockSimpleScannerClient.connect.mock.calls[0]!;

    onScannerEvent({
      event: 'scanComplete',
      images: mockScanImages(),
    });

    await vi.advanceTimersByTimeAsync(DELAY_AFTER_ACCEPT_MS);

    await vi.waitFor(() => {
      expect(
        mockSimpleScannerClient.ejectAndRescanPaperIfPresent
      ).toHaveBeenCalledTimes(2);
    });

    // isFrontSensorCovered should not be called when eject succeeds.
    expect(mockSimpleScannerClient.isFrontSensorCovered).not.toHaveBeenCalled();

    electricalAppContext.scannerTask.stop();
    await loopPromise;
  }
);

test.electrical(
  'scanner task handles analysis failure gracefully',
  async ({ electricalAppContext, mockSimpleScannerClient }) => {
    const loopPromise = runScannerTask(electricalAppContext);
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.connect).toHaveBeenCalled();
    });
    const [onScannerEvent] = mockSimpleScannerClient.connect.mock.calls[0]!;

    // A 1x1 image will fail timing mark detection, exercising the
    // analysis try/catch path. The task should continue without crashing.
    onScannerEvent({
      event: 'scanComplete',
      images: mockScanImages(),
    });

    await vi.advanceTimersByTimeAsync(DELAY_AFTER_ACCEPT_MS);

    // The session should still have the sheet even though analysis failed.
    // Use waitFor because the scanComplete handler does real disk I/O
    // (saveSheetImages); advanceTimersByTimeAsync flushes microtasks but not
    // libuv-backed completions, so the assertions can race the handler.
    await vi.waitFor(() => {
      const { session } = electricalAppContext.scannerTask.getState();
      const sessionData = session.toJSON();
      expect(sessionData.sheets).toHaveLength(1);
      expect(sessionData.sheets[0]![0].analysis).toBeUndefined();
      expect(sessionData.sheets[0]![1].analysis).toBeUndefined();
      expect(sessionData.stats).toBeUndefined();
    });

    electricalAppContext.scannerTask.stop();
    await loopPromise;
  }
);

test.electrical(
  'scanner task resets scanning when paper is at front sensor only',
  async ({ electricalAppContext, mockSimpleScannerClient }) => {
    mockSimpleScannerClient.ejectAndRescanPaperIfPresent.mockResolvedValue(
      false
    );
    mockSimpleScannerClient.isFrontSensorCovered.mockResolvedValue(true);

    const loopPromise = runScannerTask(electricalAppContext);
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.connect).toHaveBeenCalled();
    });
    const [onScannerEvent] = mockSimpleScannerClient.connect.mock.calls[0]!;

    onScannerEvent({
      event: 'scanComplete',
      images: mockScanImages(),
    });

    await vi.advanceTimersByTimeAsync(DELAY_AFTER_ACCEPT_MS);

    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.isFrontSensorCovered).toHaveBeenCalled();
    });

    // Front sensor covered should trigger a reconnect cycle.
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.connect).toHaveBeenCalledTimes(2);
    });

    electricalAppContext.scannerTask.stop();
    await loopPromise;
  }
);

test.electrical(
  'scanner task handles eject error gracefully',
  async ({ electricalAppContext, mockSimpleScannerClient }) => {
    const loopPromise = runScannerTask(electricalAppContext);
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.connect).toHaveBeenCalled();
    });
    const [onScannerEvent] = mockSimpleScannerClient.connect.mock.calls[0]!;

    onScannerEvent({
      event: 'scanComplete',
      images: mockScanImages(),
    });

    // Wait until the scanComplete handler is fully done before setting up the
    // eject rejection — the handler does real disk I/O (saveSheetImages), so
    // advanceTimersByTimeAsync alone doesn't guarantee it has finished, and a
    // racy `mockRejectedValueOnce` setup could land before or after the first
    // eject call.
    await vi.waitFor(() => {
      const { session } = electricalAppContext.scannerTask.getState();
      expect(session.toJSON().sheets).toHaveLength(1);
    });

    mockSimpleScannerClient.ejectAndRescanPaperIfPresent.mockRejectedValueOnce(
      new Error('scanner communication error')
    );

    // The main loop ejects once DELAY_AFTER_ACCEPT_MS has elapsed since the
    // scan; the mocked rejection fires there and starts the error cooldown.
    await vi.advanceTimersByTimeAsync(DELAY_AFTER_ACCEPT_MS);
    await vi.waitFor(() => {
      expect(
        mockSimpleScannerClient.ejectAndRescanPaperIfPresent.mock.settledResults
      ).toContainEqual(expect.objectContaining({ type: 'rejected' }));
    });

    // Elapse the scanner-error cooldown to allow the reset path to reconnect.
    await vi.advanceTimersByTimeAsync(DELAY_AFTER_SCANNER_ERROR_MS);

    // The error should trigger a reconnect cycle rather than crashing.
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.connect).toHaveBeenCalledTimes(2);
    });

    electricalAppContext.scannerTask.stop();
    await loopPromise;
  }
);

test.electrical(
  'scanner task disconnects while paused and reconnects on resume',
  async ({ electricalAppContext, mockSimpleScannerClient }) => {
    const loopPromise = runScannerTask(electricalAppContext);
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.connect).toHaveBeenCalledTimes(1);
    });
    mockSimpleScannerClient.isConnected.mockReturnValue(true);

    electricalAppContext.scannerTask.pause();
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.disconnect).toHaveBeenCalledTimes(1);
    });
    mockSimpleScannerClient.isConnected.mockReturnValue(false);

    electricalAppContext.scannerTask.resume();
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.connect).toHaveBeenCalledTimes(2);
    });

    electricalAppContext.scannerTask.stop();
    await loopPromise;
  }
);

test.electrical(
  'scanner task resets scanning when the mode changes',
  async ({ electricalAppContext, mockSimpleScannerClient }) => {
    const loopPromise = runScannerTask(electricalAppContext);
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.enableScanning).toHaveBeenCalledTimes(1);
    });

    const { session } = electricalAppContext.scannerTask.getState();
    electricalAppContext.scannerTask.setState({ mode: 'disabled', session });
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.disableScanning).toHaveBeenCalledTimes(1);
    });
    expect(mockSimpleScannerClient.connect).toHaveBeenCalledTimes(2);
    expect(mockSimpleScannerClient.enableScanning).toHaveBeenCalledTimes(1);

    electricalAppContext.scannerTask.stop();
    await loopPromise;
  }
);

test.electrical(
  'scanner task records a rescan that completes before the eject resolves',
  async ({ electricalAppContext, mockSimpleScannerClient }) => {
    const loopPromise = runScannerTask(electricalAppContext);
    await vi.waitFor(() => {
      expect(mockSimpleScannerClient.connect).toHaveBeenCalled();
    });
    const [onScannerEvent] = mockSimpleScannerClient.connect.mock.calls[0]!;

    mockSimpleScannerClient.ejectAndRescanPaperIfPresent.mockImplementation(
      () => {
        onScannerEvent({ event: 'scanComplete', images: mockScanImages() });
        return Promise.resolve(true);
      }
    );

    onScannerEvent({ event: 'scanComplete', images: mockScanImages() });
    await vi.waitFor(() => {
      const { session } = electricalAppContext.scannerTask.getState();
      expect(session.toJSON().sheets).toHaveLength(1);
    });

    await vi.advanceTimersByTimeAsync(DELAY_AFTER_ACCEPT_MS);
    await vi.waitFor(() => {
      const { session } = electricalAppContext.scannerTask.getState();
      expect(session.toJSON().sheets.length).toBeGreaterThanOrEqual(2);
    });

    electricalAppContext.scannerTask.stop();
    await loopPromise;
  }
);
