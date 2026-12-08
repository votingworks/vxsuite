import {
  type InsertedSmartCardAuthApi,
  buildMockInsertedSmartCardAuth,
} from '@votingworks/auth';
import { type Result, deferred, ok } from '@votingworks/basics';
import {
  DEFAULT_FAMOUS_NAMES_BALLOT_STYLE_ID,
  DEFAULT_FAMOUS_NAMES_POLLING_PLACE_ID,
  DEFAULT_FAMOUS_NAMES_PRECINCT_ID,
  DEFAULT_FAMOUS_NAMES_VOTES,
  renderBmdBallotFixture,
} from '@votingworks/bmd-ballot-fixtures';
import {
  electionFamousNames2021Fixtures,
  readElectionGeneralDefinition,
  sampleBallotImages,
} from '@votingworks/fixtures';
import {
  type MemoryFujitsuPrinterHandler,
  createMockFujitsuPrinterHandler,
} from '@votingworks/fujitsu-thermal-printer';
import * as grout from '@votingworks/grout';
import { vxFamousNamesFixtures } from '@votingworks/hmpb/fixtures';
import {
  createGrayImageData,
  RGBA_CHANNEL_COUNT,
} from '@votingworks/image-utils';
import { type Logger, mockBaseLogger } from '@votingworks/logging';
import {
  type Listener,
  type ScannerClient,
  type ScannerError,
  type ScannerEvent,
  type ScannerStatus,
  mockScannerStatus,
} from '@votingworks/pdi-scanner';
import {
  type GrayImageData,
  mapSheet,
  type RgbaImageData,
  type SheetOf,
} from '@votingworks/types';
import {
  type MockUsbDrive,
  createMockUsbDrive,
} from '@votingworks/usb-drive/mocks';
import type { Application } from 'express';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import * as tmp from 'tmp';
import { type Mocked, expect, test, vi } from 'vitest';
import { SimulatedClock } from 'xstate/lib/SimulatedClock.js';
import { createCanvas } from 'canvas';
import { listenForTest } from '@votingworks/grout-test-utils';
import { type Api, buildApp } from '../../src/app.ts';
import { type AudioPlayer, getMockAudioPlayer } from '../../src/audio/audio.ts';
import {
  createPrecinctScannerStateMachine,
  delays,
} from '../../src/scanner.ts';
import type { Store } from '../../src/store.ts';
import { type Workspace, createWorkspace } from '../../src/util/workspace.ts';
import {
  buildMockLogger,
  expectStatus,
  pdfToImageSheet,
  waitForContinuousExportToUsbDrive,
  waitForStatus,
} from './shared_helpers.ts';

export interface MockPdiScannerClient {
  emitEvent: (event: ScannerEvent) => void;
  setScannerStatus: (status: ScannerStatus) => void;
  client: Mocked<ScannerClient>;
}

export function createMockPdiScannerClient(): MockPdiScannerClient {
  const getScannerStatusMock = vi.fn();
  function setScannerStatus(status: ScannerStatus) {
    getScannerStatusMock.mockResolvedValue(ok(status));
  }
  setScannerStatus(mockScannerStatus.idleScanningDisabled);

  const listeners = new Set<Listener>();

  return {
    emitEvent: (event: ScannerEvent) => {
      // Snapshot the current set of listeners so that new listeners can be
      // added/removed as a side effect of calling a listener without also
      // receiving this event.
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
    setScannerStatus,
    client: {
      addListener: vi.fn((listener) => {
        listeners.add(listener);
        return listener;
      }),
      removeListener: vi.fn((listener) => {
        listeners.delete(listener);
      }),
      connect: vi.fn(),
      getScannerStatus: getScannerStatusMock,
      enableScanning: vi.fn().mockResolvedValue(ok()),
      disableScanning: vi.fn().mockResolvedValue(ok()),
      ejectDocument: vi.fn().mockResolvedValue(ok()),
      calibrateDoubleFeedDetection: vi.fn().mockResolvedValue(ok()),
      getDoubleFeedDetectionCalibrationConfig: vi
        .fn()
        .mockRejectedValue(new Error('Not used')),
      calibrateImageSensors: vi.fn().mockResolvedValue(ok()),
      reboot: vi.fn().mockResolvedValue(ok()),
      disconnect: vi.fn().mockResolvedValue(ok()),
      exit: vi.fn().mockResolvedValue(ok()),
    },
  };
}

export async function simulateScan(
  apiClient: grout.Client<Api>,
  mockScanner: MockPdiScannerClient,
  images: SheetOf<GrayImageData>,
  ballotsCounted = 0,
  lifetimeSheetsCounted = ballotsCounted
): Promise<void> {
  mockScanner.emitEvent({ event: 'scanStart' });
  await expectStatus(apiClient, {
    state: 'scanning',
    ballotsCounted,
    lifetimeSheetsCounted,
  });
  mockScanner.setScannerStatus(mockScannerStatus.documentInRear);
  mockScanner.emitEvent({
    event: 'scanComplete',
    images,
  });
}

export interface AppContext {
  apiClient: grout.Client<Api>;
  app: Application;
  mockAudioPlayer: Mocked<AudioPlayer>;
  mockAuth: Mocked<InsertedSmartCardAuthApi>;
  mockScanner: MockPdiScannerClient;
  workspace: Workspace;
  mockUsbDrive: MockUsbDrive;
  mockFujitsuPrinterHandler: MemoryFujitsuPrinterHandler;
  logger: Logger;
  server: Server;
  clock: SimulatedClock;
}

export function testWithApp(
  name: string,
  fn: (context: AppContext) => Promise<void>
): void {
  test(name, () => withApp(fn));
}

export async function withApp(
  fn: (context: AppContext) => Promise<void>
): Promise<void> {
  const mockAuth = buildMockInsertedSmartCardAuth(vi.fn);
  const workspace = createWorkspace(
    tmp.dirSync().name,
    mockBaseLogger({ fn: vi.fn })
  );
  const logger = buildMockLogger(mockAuth, workspace);
  const mockUsbDrive = createMockUsbDrive();
  mockUsbDrive.usbDrive.sync.expectOptionalRepeatedCallsWith().resolves(); // Called by continuous export
  const mockFujitsuPrinterHandler = createMockFujitsuPrinterHandler();
  const { printer } = mockFujitsuPrinterHandler;

  const mockScanner = createMockPdiScannerClient();
  const deferredConnect = deferred<Result<void, ScannerError>>();
  mockScanner.client.connect.mockReturnValueOnce(deferredConnect.promise);
  const clock = new SimulatedClock();
  const precinctScannerMachine = createPrecinctScannerStateMachine({
    auth: mockAuth,
    scannerClient: mockScanner.client,
    workspace,
    logger,
    usbDrive: mockUsbDrive.usbDrive,
    clock,
  });

  const mockAudioPlayer = getMockAudioPlayer() as Mocked<AudioPlayer>;

  const app = buildApp({
    audioPlayer: mockAudioPlayer,
    auth: mockAuth,
    machine: precinctScannerMachine,
    workspace,
    usbDrive: mockUsbDrive.usbDrive,
    printer,
    logger,
  });

  const { server, port } = listenForTest(app);
  const baseUrl = `http://localhost:${port}/api`;

  const apiClient = grout.createClient<Api>({ baseUrl });

  await expectStatus(apiClient, { state: 'connecting' });
  deferredConnect.resolve(ok());
  // State machine should be paused since app is not configured
  await waitForStatus(apiClient, { state: 'paused' });

  try {
    await fn({
      apiClient,
      app,
      mockAudioPlayer,
      mockAuth,
      mockScanner,
      workspace,
      mockUsbDrive,
      mockFujitsuPrinterHandler,
      logger,
      server,
      clock,
    });
    mockUsbDrive.assertComplete();
  } finally {
    await waitForContinuousExportToUsbDrive(workspace.store);
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    precinctScannerMachine.stop();
    workspace.unconfigure();
    workspace[Symbol.dispose]();
  }
}

export const POLLING_PLACE_ID_COMPLETE_HMPB = '20-polling-place';
export const POLLING_PLACE_ID_OVERVOTE_HMPB = POLLING_PLACE_ID_COMPLETE_HMPB;
export const POLLING_PLACE_ID_COMPETE_BMD =
  DEFAULT_FAMOUS_NAMES_POLLING_PLACE_ID;

/**
 * Reshapes RGBA image data into the grayscale (one byte per pixel) image data
 * the real PDI scanner client emits. See `libs/pdi-scanner/src/ts/scanner_client.ts`.
 * Assumes the RGBA image was actually expanded from a grayscale image originally.
 */
function toGrayscaleImageData({
  width,
  height,
  data,
}: RgbaImageData): GrayImageData {
  const pixels = new Uint8ClampedArray(width * height);
  for (let i = 0; i < pixels.length; i += 1) {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    pixels[i] = data[i * RGBA_CHANNEL_COUNT]!;
  }
  return createGrayImageData(pixels, width, height);
}

export function toGrayscaleSheet(
  sheet: SheetOf<RgbaImageData>
): SheetOf<GrayImageData> {
  return mapSheet(sheet, toGrayscaleImageData);
}

/**
 * Scan images as the scanner client emits them: grayscale, one byte per
 * pixel. The fixtures render as RGBA, so each sheet is reshaped to match real
 * hardware.
 */
export const ballotImages = {
  completeHmpb: async () =>
    toGrayscaleSheet(
      await pdfToImageSheet(
        Uint8Array.from(await readFile(vxFamousNamesFixtures.blankBallotPath))
      )
    ),
  completeHmpbInvalidScale: async () => {
    const scale = 0.95;
    const sheet = await pdfToImageSheet(
      Uint8Array.from(await readFile(vxFamousNamesFixtures.blankBallotPath)),
      {
        scale: (200 / 72) * scale,
      }
    );
    const canvas = createCanvas(
      sheet[0].width / scale,
      sheet[0].height / scale
    );
    return toGrayscaleSheet(
      mapSheet(sheet, (page) => {
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.putImageData(
          page,
          Math.round((canvas.width - page.width) / 2),
          Math.round((canvas.height - page.height) / 2)
        );
        return ctx.getImageData(
          0,
          0,
          canvas.width,
          canvas.height
        ) as RgbaImageData;
      })
    );
  },
  completeBmd: async (ballotAuditId?: string) =>
    toGrayscaleSheet(
      await pdfToImageSheet(
        await renderBmdBallotFixture({
          electionDefinition:
            electionFamousNames2021Fixtures.readElectionDefinition(),
          ballotStyleId: DEFAULT_FAMOUS_NAMES_BALLOT_STYLE_ID,
          precinctId: DEFAULT_FAMOUS_NAMES_PRECINCT_ID,
          votes: DEFAULT_FAMOUS_NAMES_VOTES,
          ballotAuditId,
        })
      )
    ),
  overvoteHmpb: async () =>
    toGrayscaleSheet(
      await pdfToImageSheet(
        Uint8Array.from(await readFile(vxFamousNamesFixtures.markedBallotPath))
      )
    ),
  misvotedHmpb: async () =>
    toGrayscaleSheet(
      await pdfToImageSheet(
        Uint8Array.from(
          await readFile(vxFamousNamesFixtures.misvotedBallotPath)
        )
      )
    ),
  wrongElectionBmd: async () =>
    toGrayscaleSheet(
      await pdfToImageSheet(
        await renderBmdBallotFixture({
          electionDefinition: readElectionGeneralDefinition(),
        })
      )
    ),
  blankSheet: async () =>
    toGrayscaleSheet([
      await sampleBallotImages.blankPage.asImageData(),
      await sampleBallotImages.blankPage.asImageData(),
    ]),
} satisfies Record<string, () => Promise<SheetOf<GrayImageData>>>;

export async function scanBallot(
  mockScanner: MockPdiScannerClient,
  clock: SimulatedClock,
  apiClient: grout.Client<Api>,
  store: Store,
  initialBallotsCounted: number,
  options: {
    waitForContinuousExportToUsbDrive?: boolean;
    ballotImages?: SheetOf<GrayImageData>;
    initialLifetimeSheetsCounted?: number;
  } = {}
): Promise<void> {
  const initialLifetimeSheetsCounted =
    options.initialLifetimeSheetsCounted ?? initialBallotsCounted;
  clock.increment(delays.DELAY_SCANNING_ENABLED_POLLING_INTERVAL);
  await waitForStatus(apiClient, {
    state: 'waiting_for_ballot',
    ballotsCounted: initialBallotsCounted,
    lifetimeSheetsCounted: initialLifetimeSheetsCounted,
  });

  await simulateScan(
    apiClient,
    mockScanner,
    options.ballotImages ?? (await ballotImages.completeBmd()),
    initialBallotsCounted,
    initialLifetimeSheetsCounted
  );

  await waitForStatus(apiClient, {
    state: 'accepting',
    ballotsCounted: initialBallotsCounted,
    lifetimeSheetsCounted: initialLifetimeSheetsCounted,
    interpretation: { type: 'ValidSheet' },
  });

  expect(mockScanner.client.ejectDocument).toHaveBeenCalledWith('toRear');

  mockScanner.setScannerStatus(mockScannerStatus.idleScanningDisabled);
  clock.increment(delays.DELAY_SCANNER_STATUS_POLLING_INTERVAL);
  await waitForStatus(apiClient, {
    state: 'accepted',
    interpretation: { type: 'ValidSheet' },
    ballotsCounted: initialBallotsCounted + 1,
    lifetimeSheetsCounted: initialLifetimeSheetsCounted + 1,
  });

  await apiClient.readyForNextBallot();

  await waitForStatus(apiClient, {
    state: 'waiting_for_ballot',
    ballotsCounted: initialBallotsCounted + 1,
    lifetimeSheetsCounted: initialLifetimeSheetsCounted + 1,
  });

  if (options.waitForContinuousExportToUsbDrive ?? true) {
    await waitForContinuousExportToUsbDrive(store);
  }
}
