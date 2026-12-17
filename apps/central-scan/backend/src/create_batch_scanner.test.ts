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
  isImprinterDetected,
  canEjectDoubleFeeds,
}: {
  isImprinterDetected: boolean;
  canEjectDoubleFeeds: boolean;
}) {
  const state: { attached: boolean } = { attached: false };
  const control: BatchControl = {
    scanSheet: vi.fn(),
    endBatch: vi.fn(),
  };
  const scanner = {
    isAttached: vi.fn(() => state.attached),
    isImprinterDetected: vi.fn(() => Promise.resolve(isImprinterDetected)),
    canEjectDoubleFeeds: vi.fn(() => canEjectDoubleFeeds),
    startBatch: vi.fn(() => control),
  } satisfies BatchScanner;
  return { scanner, control, state };
}

function setUp() {
  const deskPro = fakeScanner({
    isImprinterDetected: true,
    canEjectDoubleFeeds: true,
  });
  const fujitsu = fakeScanner({
    isImprinterDetected: false,
    canEjectDoubleFeeds: false,
  });
  const scanner = new AttachedBatchScanner({
    deskPro: deskPro.scanner,
    fujitsu: fujitsu.scanner,
  });
  return { deskPro, fujitsu, scanner };
}

test('uses the DeskPro while it is attached', async () => {
  const { deskPro, fujitsu, scanner } = setUp();
  deskPro.state.attached = true;
  fujitsu.state.attached = true;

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

test('uses the Fujitsu while it is attached and the DeskPro is not', async () => {
  const { deskPro, fujitsu, scanner } = setUp();
  fujitsu.state.attached = true;

  expect(scanner.isAttached()).toEqual(true);
  expect(await scanner.isImprinterDetected()).toEqual(false);
  expect(scanner.canEjectDoubleFeeds()).toEqual(false);
  expect(scanner.startBatch()).toEqual(fujitsu.control);
  expect(deskPro.scanner.isImprinterDetected).not.toHaveBeenCalled();
  expect(deskPro.scanner.startBatch).not.toHaveBeenCalled();
});

test('checks each scanner at most once per attachment check', () => {
  const { deskPro, fujitsu, scanner } = setUp();
  fujitsu.state.attached = true;

  expect(scanner.isAttached()).toEqual(true);
  expect(deskPro.scanner.isAttached).toHaveBeenCalledTimes(1);
  expect(fujitsu.scanner.isAttached).toHaveBeenCalledTimes(1);
});

test('uses the Fujitsu when neither scanner has been attached', () => {
  const { fujitsu, scanner } = setUp();

  expect(scanner.isAttached()).toEqual(false);
  expect(scanner.startBatch()).toEqual(fujitsu.control);
});

test('keeps using the DeskPro after it goes off USB', () => {
  const { deskPro, fujitsu, scanner } = setUp();
  deskPro.state.attached = true;
  expect(scanner.isAttached()).toEqual(true);

  deskPro.state.attached = false;
  expect(scanner.isAttached()).toEqual(false);
  expect(scanner.canEjectDoubleFeeds()).toEqual(true);
  expect(scanner.startBatch()).toEqual(deskPro.control);
  expect(fujitsu.scanner.startBatch).not.toHaveBeenCalled();

  fujitsu.state.attached = true;
  expect(scanner.startBatch()).toEqual(fujitsu.control);
});

test('asks the DeskPro about its imprinter if it is attached while the Fujitsu is asked', async () => {
  const { deskPro, fujitsu, scanner } = setUp();
  fujitsu.state.attached = true;
  fujitsu.scanner.isImprinterDetected.mockImplementationOnce(() => {
    deskPro.state.attached = true;
    return Promise.resolve(false);
  });

  expect(await scanner.isImprinterDetected()).toEqual(true);
  expect(fujitsu.scanner.isImprinterDetected).toHaveBeenCalledOnce();
  expect(deskPro.scanner.isImprinterDetected).toHaveBeenCalledOnce();
  expect(scanner.startBatch()).toEqual(deskPro.control);
});
