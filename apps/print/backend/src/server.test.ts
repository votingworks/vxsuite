import {
  beforeEach,
  expect,
  test,
  vi,
  type MockedFunction,
  afterEach,
} from 'vitest';
import { EventEmitter } from 'node:events';
import { LogEventId, mockBaseLogger } from '@votingworks/logging';
import { makeTemporaryDirectory } from '@votingworks/fixtures';
import { buildMockDippedSmartCardAuth } from '@votingworks/auth';
import { testDetectDevices } from '@votingworks/backend/test-utils';
import type { Application } from 'express';
import { start } from './server.ts';
import { createWorkspace, type Workspace } from './util/workspace.ts';
import { PORT } from './globals.ts';
import { buildApp } from './app.ts';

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

vi.mock('./app');
let workspace!: Workspace;

const mockBuildApp = buildApp as MockedFunction<typeof buildApp>;

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  workspace[Symbol.dispose]();
});

function mockServer() {
  const server = new EventEmitter();
  return Object.assign(server, {
    close: vi.fn(() => server.emit('close')),
  });
}

test('start passes context to `buildApp`', () => {
  const listen = vi.fn((_port: number, callback: () => unknown) => {
    callback();
    return mockServer();
  });
  mockBuildApp.mockReturnValueOnce({ listen } as unknown as Application);

  const baseLogger = mockBaseLogger({ fn: vi.fn });
  workspace = createWorkspace(makeTemporaryDirectory(), baseLogger);
  const auth = buildMockDippedSmartCardAuth(vi.fn);

  start({
    auth,
    baseLogger,
    workspace,
  });

  expect(mockBuildApp).toHaveBeenCalledWith({
    workspace,
    auth,
    logger: expect.anything(),
    usbDrive: expect.anything(),
    printer: expect.anything(),
  });
  expect(listen).toHaveBeenCalledWith(PORT, expect.any(Function));

  expect(baseLogger.log).toHaveBeenCalledWith(
    LogEventId.ApplicationStartup,
    'system',
    {
      message: expect.stringContaining('VxPrint backend running'),
      disposition: 'success',
    }
  );
});

test('DataCheckOnStartup log when no ballot print counts are present', () => {
  const listen = vi.fn((_port: number, callback: () => unknown) => {
    callback();
    return mockServer();
  });
  mockBuildApp.mockReturnValueOnce({ listen } as unknown as Application);

  const baseLogger = mockBaseLogger({ fn: vi.fn });
  workspace = createWorkspace(makeTemporaryDirectory(), baseLogger);
  const auth = buildMockDippedSmartCardAuth(vi.fn);

  start({ auth, baseLogger, workspace });

  expect(baseLogger.log).toHaveBeenCalledWith(
    LogEventId.DataCheckOnStartup,
    'system',
    {
      message:
        'No ballot print counts are present in the database on machine startup.',
      ballotPrintCount: 0,
    }
  );
});

test('DataCheckOnStartup log when ballot print counts are present', () => {
  const listen = vi.fn((_port: number, callback: () => unknown) => {
    callback();
    return mockServer();
  });
  mockBuildApp.mockReturnValueOnce({ listen } as unknown as Application);

  const baseLogger = mockBaseLogger({ fn: vi.fn });
  workspace = createWorkspace(makeTemporaryDirectory(), baseLogger);
  vi.spyOn(workspace.store, 'getTotalBallotPrintCount').mockReturnValue(5);
  const auth = buildMockDippedSmartCardAuth(vi.fn);

  start({ auth, baseLogger, workspace });

  expect(baseLogger.log).toHaveBeenCalledWith(
    LogEventId.DataCheckOnStartup,
    'system',
    {
      message:
        'Ballot print counts are present in the database on machine startup.',
      ballotPrintCount: 5,
    }
  );
});

test('logs device attach/unattach events', () => {
  const server = mockServer();
  mockBuildApp.mockReturnValueOnce({
    listen: vi.fn().mockReturnValue(server),
  } as unknown as Application);

  const baseLogger = mockBaseLogger({ fn: vi.fn });
  workspace = createWorkspace(makeTemporaryDirectory(), baseLogger);

  start({
    auth: buildMockDippedSmartCardAuth(vi.fn),
    baseLogger,
    workspace,
  });

  testDetectDevices(baseLogger, expect);

  server.close();
});
