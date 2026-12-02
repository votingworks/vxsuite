import {
  afterEach,
  beforeEach,
  expect,
  type MockedFunction,
  test,
  vi,
} from 'vitest';
import { EventEmitter } from 'node:events';
import { mockBaseLogger } from '@votingworks/logging';
import { makeTemporaryDirectory } from '@votingworks/fixtures';
import { buildMockInsertedSmartCardAuth } from '@votingworks/auth';
import type { Application } from 'express';
import { expectToHaveBeenCalledWith } from '@votingworks/test-utils/expect';
import { testDetectDevices } from '@votingworks/backend/test-utils';
import { start } from './server.ts';
import { createWorkspace, type Workspace } from './util/workspace.ts';
import { buildApp } from './app.ts';
import { getMockAudioPlayer, newAudioPlayer } from './audio/player.ts';
import { buildMockLogger } from '../test/app_helpers.ts';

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
vi.mock('./barcodes', async () => {
  // vi.mock factories are hoisted above imports, so the top-level
  // `mockConstructor` is in TDZ here — resolve test-utils lazily and alias
  // to avoid shadowing the outer import.
  const { mockConstructor: mockCtor } = await import('@votingworks/test-utils');
  return {
    BarcodeClient: vi.fn().mockImplementation(
      mockCtor(() => ({
        on: vi.fn(),
        shutDown: vi.fn().mockResolvedValue(undefined),
        getConnectionStatus: vi.fn().mockReturnValue(false),
      }))
    ),
  };
});

vi.mock(import('./audio/player.ts'), async (importActual) => {
  const actual = await importActual();
  return {
    ...actual,
    newAudioPlayer: vi.fn(),
  };
});

const buildAppMock = buildApp as MockedFunction<typeof buildApp>;

const mockAudioPlayerInit = vi.mocked(newAudioPlayer);

let workspace!: Workspace;

beforeEach(() => {
  workspace = createWorkspace(
    makeTemporaryDirectory(),
    mockBaseLogger({ fn: vi.fn })
  );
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

test('start passes context to `buildApp`', async () => {
  const listen = vi.fn((_port: number, callback: () => unknown) => {
    callback();
    return mockServer();
  });
  const auth = buildMockInsertedSmartCardAuth(vi.fn);
  const logger = buildMockLogger(auth, workspace);
  buildAppMock.mockReturnValueOnce({ listen } as unknown as Application);

  const mockAudioPlayer = getMockAudioPlayer();
  mockAudioPlayerInit.mockResolvedValueOnce(mockAudioPlayer);

  const server = await start({
    auth,
    baseLogger: logger,
    port: 0,
    workspace,
  });

  expect(buildAppMock.mock.lastCall?.[0]).toEqual({
    audioPlayer: mockAudioPlayer,
    auth: expect.anything(),
    barcodeClient: expect.anything(),
    logger: expect.anything(),
    workspace,
    usbDrive: expect.anything(),
    printer: expect.anything(),
  });
  expect(listen).toHaveBeenNthCalledWith(1, 0, expect.any(Function));

  expectToHaveBeenCalledWith(mockAudioPlayerInit, {
    logger: expect.anything(),
  });

  server.close();
});

test('logs device attach/unattach events', async () => {
  const auth = buildMockInsertedSmartCardAuth(vi.fn);
  const logger = buildMockLogger(auth, workspace);
  buildAppMock.mockReturnValueOnce({
    listen: vi.fn().mockReturnValue(mockServer()),
  } as unknown as Application);
  mockAudioPlayerInit.mockResolvedValueOnce(getMockAudioPlayer());

  const server = await start({
    auth,
    baseLogger: logger,
    port: 0,
    workspace,
  });

  testDetectDevices(logger, expect);

  server.close();
});
