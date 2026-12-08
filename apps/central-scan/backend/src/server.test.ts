import { expect, onTestFinished, test, vi } from 'vitest';
import { buildMockDippedSmartCardAuth } from '@votingworks/auth';
import { randomUUID as uuid } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  electionGridLayoutNewHampshireTestBallotFixtures,
  makeTemporaryDirectory,
} from '@votingworks/fixtures';
import { anyPollingPlace, TEST_JURISDICTION } from '@votingworks/types';
import { createMockUsbDrive } from '@votingworks/usb-drive/mocks';
import { testDetectDevices } from '@votingworks/backend/test-utils';
import { EventEmitter } from 'node:events';
import type { Server } from 'node:http';
import { LogEventId, mockBaseLogger } from '@votingworks/logging';
import { createWorkspace } from './util/workspace.ts';
import { buildMockLogger, configureStore } from '../test/helpers/setup_app.ts';
import { makeMockScanner } from '../test/util/mocks.ts';
import { createBatchScannerStateMachine } from './scanner.ts';
import { buildCentralScannerApp } from './app.ts';
import { start } from './server.ts';

vi.mock(import('@votingworks/usb-drive'), async (importActual) => {
  const actual = await importActual();
  const fixtures = await import('@votingworks/fixtures');
  return {
    ...actual,
    detectUsbDriveFromEnv: ({ logger }) =>
      actual.detectUsbDrive({
        logger,
        platform: new actual.SimulatedUsbPlatform(
          fixtures.makeTemporaryDirectory()
        ),
      }),
  };
});

test('logs device attach/un-attach events', () => {
  const auth = buildMockDippedSmartCardAuth(vi.fn);
  const workspace = createWorkspace(
    makeTemporaryDirectory(),
    mockBaseLogger({ fn: vi.fn })
  );
  const logger = buildMockLogger(auth, workspace);
  const { usbDrive } = createMockUsbDrive();
  const scanner = makeMockScanner();
  const machine = createBatchScannerStateMachine({
    workspace,
    logger,
    scanner,
  });
  onTestFinished(() => machine.stop());
  const app = buildCentralScannerApp({
    auth,
    workspace,
    logger,
    usbDrive,
    scanner,
    machine,
  });

  // don't actually listen
  vi.spyOn(app, 'listen').mockImplementationOnce((_port, onListening) => {
    onListening?.();
    return new EventEmitter() as unknown as Server;
  });
  vi.spyOn(console, 'log').mockReturnValue();

  // start up the server
  start({ app, workspace, port: 3005, logger });

  testDetectDevices(logger, expect);
});

test('logs when sheet counts are present at startup', async () => {
  const auth = buildMockDippedSmartCardAuth(vi.fn);
  const workspace = createWorkspace(
    makeTemporaryDirectory(),
    mockBaseLogger({ fn: vi.fn })
  );

  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  const { election } = electionDefinition;
  await configureStore(workspace.store, {
    electionDefinition,
    jurisdiction: TEST_JURISDICTION,
    electionPackageHash: 'test-election-package-hash',
    pollingPlaceId: anyPollingPlace(election).id,
  });

  expect(workspace.store.getBallotsCounted()).toEqual(0);
  // Create a finished batch with a sheet in it
  const batchId = workspace.store.addBatch();
  workspace.store.addSheet(uuid(), batchId, [
    {
      imagePath: '/tmp/front-page.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
    {
      imagePath: '/tmp/back-page.png',
      interpretation: {
        type: 'UnreadablePage',
      },
    },
  ]);
  workspace.store.finishBatch(batchId);
  expect(workspace.store.getBallotsCounted()).toEqual(1);

  const logger = buildMockLogger(auth, workspace);
  const { usbDrive } = createMockUsbDrive();
  const scanner = makeMockScanner();
  const machine = createBatchScannerStateMachine({
    workspace,
    logger,
    scanner,
  });
  onTestFinished(() => machine.stop());
  const app = buildCentralScannerApp({
    auth,
    workspace,
    logger,
    usbDrive,
    scanner,
    machine,
  });

  // don't actually listen
  vi.spyOn(app, 'listen').mockImplementationOnce((_port, onListening) => {
    onListening?.();
    return new EventEmitter() as unknown as Server;
  });
  vi.spyOn(console, 'log').mockReturnValue();

  // start up the server
  start({ app, workspace, port: 3005, logger });

  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.DataCheckOnStartup,
    'system',
    {
      message:
        'Scanned ballot data is present in the database at machine startup.',
      sheetCount: 1,
    }
  );
});

test('logs when sheet counts are not present at startup', () => {
  const auth = buildMockDippedSmartCardAuth(vi.fn);
  const workspace = createWorkspace(
    makeTemporaryDirectory(),
    mockBaseLogger({ fn: vi.fn })
  );
  const logger = buildMockLogger(auth, workspace);
  const { usbDrive } = createMockUsbDrive();
  const scanner = makeMockScanner();
  const machine = createBatchScannerStateMachine({
    workspace,
    logger,
    scanner,
  });
  onTestFinished(() => machine.stop());
  const app = buildCentralScannerApp({
    auth,
    workspace,
    logger,
    usbDrive,
    scanner,
    machine,
  });

  // don't actually listen
  vi.spyOn(app, 'listen').mockImplementationOnce((_port, onListening) => {
    onListening?.();
    return new EventEmitter() as unknown as Server;
  });
  vi.spyOn(console, 'log').mockReturnValue();

  // start up the server
  start({ app, workspace, port: 3005, logger });

  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.DataCheckOnStartup,
    'system',
    {
      message:
        'No scanned ballot data is present in the database at machine startup.',
      sheetCount: 0,
    }
  );
  expect(logger.log).not.toHaveBeenCalledWith(
    LogEventId.IncompleteBatchesDiscarded,
    expect.anything(),
    expect.anything()
  );
  expect(workspace.getDiscardedBatches()).toBeUndefined();
});

test('removes unfinished batches and orphaned batch image directories at startup', async () => {
  const auth = buildMockDippedSmartCardAuth(vi.fn);
  const workspace = createWorkspace(
    makeTemporaryDirectory(),
    mockBaseLogger({ fn: vi.fn })
  );

  const electionDefinition =
    electionGridLayoutNewHampshireTestBallotFixtures.readElectionDefinition();
  await configureStore(workspace.store, {
    electionDefinition,
    jurisdiction: TEST_JURISDICTION,
    electionPackageHash: 'test-election-package-hash',
    pollingPlaceId: anyPollingPlace(electionDefinition.election).id,
  });

  const finishedBatchId = workspace.store.addBatch();
  workspace.store.finishBatch(finishedBatchId);
  const deletedBatchId = workspace.store.addBatch();
  workspace.store.finishBatch(deletedBatchId);
  workspace.store.deleteBatch(deletedBatchId);
  const unfinishedBatchId = workspace.store.addBatch();
  workspace.store.addSheet(uuid(), unfinishedBatchId, [
    {
      imagePath: '/tmp/front-page.png',
      interpretation: { type: 'UnreadablePage' },
    },
    {
      imagePath: '/tmp/back-page.png',
      interpretation: { type: 'UnreadablePage' },
    },
  ]);
  const strayBatchImagesPath = workspace.batchImagesPath(uuid());
  for (const batchImagesPath of [
    workspace.batchImagesPath(finishedBatchId),
    workspace.batchImagesPath(deletedBatchId),
    workspace.batchImagesPath(unfinishedBatchId),
    strayBatchImagesPath,
  ]) {
    mkdirSync(batchImagesPath);
  }
  const otherPath = join(workspace.ballotImagesPath, 'other.png');
  writeFileSync(otherPath, '');

  const logger = buildMockLogger(auth, workspace);
  const { usbDrive } = createMockUsbDrive();
  const scanner = makeMockScanner();
  const machine = createBatchScannerStateMachine({
    workspace,
    logger,
    scanner,
  });
  onTestFinished(() => machine.stop());
  const app = buildCentralScannerApp({
    auth,
    workspace,
    logger,
    usbDrive,
    scanner,
    machine,
  });

  // don't actually listen
  vi.spyOn(app, 'listen').mockImplementationOnce((_port, onListening) => {
    onListening?.();
    return new EventEmitter() as unknown as Server;
  });
  vi.spyOn(console, 'log').mockReturnValue();

  // start up the server
  start({ app, workspace, port: 3005, logger });

  expect(workspace.store.getAllBatchIds().sort()).toEqual(
    [finishedBatchId, deletedBatchId].sort()
  );
  expect(existsSync(workspace.batchImagesPath(finishedBatchId))).toEqual(true);
  expect(existsSync(workspace.batchImagesPath(deletedBatchId))).toEqual(true);
  expect(existsSync(workspace.batchImagesPath(unfinishedBatchId))).toEqual(
    false
  );
  expect(existsSync(strayBatchImagesPath)).toEqual(false);
  expect(existsSync(otherPath)).toEqual(true);

  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.IncompleteBatchesDiscarded,
    'system',
    expect.objectContaining({ batchCount: 1, sheetCount: 1 })
  );
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.DataCheckOnStartup,
    'system',
    expect.objectContaining({ sheetCount: 0 })
  );
  expect(workspace.getDiscardedBatches()).toEqual({
    batchCount: 1,
    sheetCount: 1,
  });
});
