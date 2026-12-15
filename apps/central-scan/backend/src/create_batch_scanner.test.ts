import { beforeEach, expect, test, vi } from 'vitest';
import { ScannerClient } from '@votingworks/deskpro-scanner';
import { BaseLogger, LogSource } from '@votingworks/logging';
import {
  BooleanEnvironmentVariableName,
  getFeatureFlagMock,
} from '@votingworks/utils';
import type { BatchControl, BatchScanner } from './batch_scanner.ts';
import {
  AttachedBatchScanner,
  createBatchScanner,
} from './create_batch_scanner.ts';
import { DeskProBatchScanner } from './deskpro_batch_scanner.ts';
import { FujitsuScanner } from './fujitsu_scanner.ts';
import { MockBatchScanner } from './mock_batch_scanner.ts';

const featureFlagMock = getFeatureFlagMock();
vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

vi.mock(import('./mock_batch_scanner.ts'));
vi.mock(import('./deskpro_batch_scanner.ts'));
vi.mock(import('./fujitsu_scanner.ts'), async (importActual) => ({
  ...(await importActual()),
  FujitsuScanner: vi.fn(),
}));
vi.mock(import('@votingworks/deskpro-scanner'));

const logger = new BaseLogger(LogSource.VxCentralScanService);

beforeEach(() => {
  featureFlagMock.resetFeatureFlags();
});

test('creates a scanner for whichever real scanner is attached by default', () => {
  const { scanner, mockBatchScanner } = createBatchScanner({ logger });
  expect(scanner).toBeInstanceOf(AttachedBatchScanner);
  expect(mockBatchScanner).toBeUndefined();
  expect(FujitsuScanner).toHaveBeenCalledOnce();

  const [{ createClient }] = vi.mocked(DeskProBatchScanner).mock.calls[0]!;
  expect(createClient()).toBeInstanceOf(ScannerClient);
});

test('creates a mock scanner when the mock scanner flag is enabled', () => {
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.USE_MOCK_CENTRAL_SCANNER
  );
  const { scanner, mockBatchScanner } = createBatchScanner({ logger });
  expect(mockBatchScanner).toBeInstanceOf(MockBatchScanner);
  expect(scanner).toEqual(mockBatchScanner);
});

function fakeScanner({
  isAttached,
  isImprinterDetected,
  canEjectDoubleFeeds,
}: {
  isAttached: boolean;
  isImprinterDetected: boolean;
  canEjectDoubleFeeds: boolean;
}) {
  const control: BatchControl = {
    scanSheet: vi.fn(),
    endBatch: vi.fn(),
  };
  const scanner = {
    isAttached: vi.fn(() => isAttached),
    isImprinterDetected: vi.fn(() => Promise.resolve(isImprinterDetected)),
    canEjectDoubleFeeds: vi.fn(() => canEjectDoubleFeeds),
    startBatch: vi.fn(() => control),
  } satisfies BatchScanner;
  return { scanner, control };
}

test('uses the DeskPro while it is attached', async () => {
  const deskPro = fakeScanner({
    isAttached: true,
    isImprinterDetected: true,
    canEjectDoubleFeeds: true,
  });
  const fujitsu = fakeScanner({
    isAttached: true,
    isImprinterDetected: false,
    canEjectDoubleFeeds: false,
  });
  const scanner = new AttachedBatchScanner({
    deskPro: deskPro.scanner,
    fujitsu: fujitsu.scanner,
  });

  expect(scanner.isAttached()).toEqual(true);
  expect(await scanner.isImprinterDetected()).toEqual(true);
  expect(scanner.canEjectDoubleFeeds()).toEqual(true);
  expect(scanner.startBatch({ pageSize: 'letter' })).toEqual(deskPro.control);
  expect(deskPro.scanner.startBatch).toHaveBeenCalledWith({
    pageSize: 'letter',
  });
  expect(fujitsu.scanner.isAttached).not.toHaveBeenCalled();
  expect(fujitsu.scanner.startBatch).not.toHaveBeenCalled();
});

test('uses the Fujitsu when no DeskPro is attached', async () => {
  const deskPro = fakeScanner({
    isAttached: false,
    isImprinterDetected: true,
    canEjectDoubleFeeds: true,
  });
  const fujitsu = fakeScanner({
    isAttached: true,
    isImprinterDetected: false,
    canEjectDoubleFeeds: false,
  });
  const scanner = new AttachedBatchScanner({
    deskPro: deskPro.scanner,
    fujitsu: fujitsu.scanner,
  });

  expect(scanner.isAttached()).toEqual(true);
  expect(await scanner.isImprinterDetected()).toEqual(false);
  expect(scanner.canEjectDoubleFeeds()).toEqual(false);
  expect(scanner.startBatch()).toEqual(fujitsu.control);
  expect(deskPro.scanner.isImprinterDetected).not.toHaveBeenCalled();
  expect(deskPro.scanner.startBatch).not.toHaveBeenCalled();
});

test('is not attached when neither scanner is', () => {
  const scanner = new AttachedBatchScanner({
    deskPro: fakeScanner({
      isAttached: false,
      isImprinterDetected: false,
      canEjectDoubleFeeds: true,
    }).scanner,
    fujitsu: fakeScanner({
      isAttached: false,
      isImprinterDetected: false,
      canEjectDoubleFeeds: false,
    }).scanner,
  });
  expect(scanner.isAttached()).toEqual(false);
});
