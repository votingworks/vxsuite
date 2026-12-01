/// <reference types="w3c-web-usb" />
import { type Result, sleep } from '@votingworks/basics';
import type { CoderError } from '@votingworks/message-coder';
import makeDebug from 'debug';
import { BLANK_PAGE_IMAGE_DATA, toGrayScale } from '@votingworks/image-utils';
import type { GrayImageData, RgbaImageData } from '@votingworks/types';
import type {
  PaperHandlerStatus,
  PrinterStatusRealTimeExchangeResponse,
  SensorStatusRealTimeExchangeResponse,
} from './coders.ts';
import type { ScannerCapability } from './scanner_capability.ts';
import type { PaperHandlerDriverInterface } from './driver_interface.ts';
import type { PrintingSpeed } from './constants.ts';
import { defaultPaperHandlerStatus } from './test_utils.ts';

const debug = makeDebug('custom-paper-handler:mock-driver');

// @coverage-defer
// USBOutTransferResult is undefined at runtime
function makeUsbOutTransferResult(
  status: USBTransferStatus,
  bytesWritten: number
) {
  return {
    status,
    bytesWritten,
  };
}

const MOCK_STATUSES_DEFINITIONS = {
  noPaper: defaultPaperHandlerStatus(),
  paperInserted: {
    ...defaultPaperHandlerStatus(),
    paperInputLeftInnerSensor: true,
    paperInputLeftOuterSensor: true,
    paperInputRightInnerSensor: true,
    paperInputRightOuterSensor: true,
  },
  paperPartiallyInserted: {
    ...defaultPaperHandlerStatus(),
    paperInputLeftOuterSensor: true,
  },
  paperInScannerNotParked: {
    ...defaultPaperHandlerStatus(),
    paperInputLeftInnerSensor: true,
    paperInputLeftOuterSensor: true,
    paperInputRightInnerSensor: true,
    paperInputRightOuterSensor: true,
    paperPreCisSensor: true,
  },
  paperJammed: {
    ...defaultPaperHandlerStatus(),
    paperJam: true,
    paperPreCisSensor: true,
  },
  paperJammedNoPaper: {
    ...defaultPaperHandlerStatus(),
    paperJam: true,
  },
  paperParked: {
    ...defaultPaperHandlerStatus(),
    paperPreCisSensor: true,
    parkSensor: true,
  },
  presentingPaper: {
    ...defaultPaperHandlerStatus(),
    paperInputLeftInnerSensor: true,
    paperInputLeftOuterSensor: true,
    paperInputRightInnerSensor: true,
    paperInputRightOuterSensor: true,
    preHeadSensor: true,
  },
} as const satisfies Readonly<Record<string, PaperHandlerStatus>>;

export type MockPaperHandlerStatus = keyof typeof MOCK_STATUSES_DEFINITIONS;

export class MockPaperHandlerDriver implements PaperHandlerDriverInterface {
  private statusRef: PaperHandlerStatus = defaultPaperHandlerStatus();
  private mockStatus: MockPaperHandlerStatus = 'noPaper';
  private mockPaperContents?: RgbaImageData;
  private coverOpen = false;

  constructor() {
    this.setMockStatus('noPaper');
  }

  // @coverage-defer
  connect(): Promise<void> {
    return Promise.resolve();
  }

  // @coverage-defer
  disconnect(): Promise<void> {
    return Promise.resolve();
  }

  // @coverage-defer
  transferInGeneric(): Promise<USBInTransferResult> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  transferInAcknowledgement(): Promise<boolean> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  clearGenericInBuffer(): Promise<void> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  transferOutRealTime(): Promise<USBOutTransferResult> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  transferInRealTime(): Promise<USBInTransferResult> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  handleRealTimeExchange(): Promise<Result<never, CoderError>> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  transferOutGeneric(): Promise<USBOutTransferResult> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  initializePrinter(): Promise<void> {
    debug('initializePrinter called');
    return Promise.resolve();
  }

  // @coverage-defer
  validateRealTimeExchangeResponse(): void {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  getScannerStatus(): Promise<SensorStatusRealTimeExchangeResponse> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  getPrinterStatus(): Promise<PrinterStatusRealTimeExchangeResponse> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  async abortScan(): Promise<void> {
    await sleep(500);
  }

  // @coverage-defer
  async resetScan(): Promise<void> {
    await sleep(500);
  }

  getPaperHandlerStatus(): Promise<PaperHandlerStatus> {
    return Promise.resolve(this.statusRef);
  }

  // @coverage-defer
  handleGenericCommandWithAcknowledgement(): Promise<boolean> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  getScannerCapability(): Promise<ScannerCapability> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  syncScannerConfig(): Promise<boolean> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  setScanLight(): Promise<boolean> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  setScanDataFormat(): Promise<boolean> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  setScanResolution(): Promise<boolean> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  setPaperMovementAfterScan(): Promise<boolean> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  setScanDirection(): Promise<boolean> {
    return Promise.resolve(true);
  }

  scan(): Promise<RgbaImageData> {
    // @coverage-defer
    return Promise.resolve(this.mockPaperContents || BLANK_PAGE_IMAGE_DATA);
  }

  async scanAndCrop(): Promise<GrayImageData> {
    const { data, width, height } = await this.scan();
    return toGrayScale(data, width, height);
  }

  loadPaper(): Promise<boolean> {
    this.setMockStatus('paperInScannerNotParked');

    return Promise.resolve(true);
  }

  async ejectPaperToFront(): Promise<boolean> {
    this.setMockStatus('noPaper');

    return Promise.resolve(true);
  }

  async parkPaper(): Promise<boolean> {
    this.setMockStatus('paperParked');

    return Promise.resolve(true);
  }

  async presentPaper(): Promise<boolean> {
    this.setMockStatus('presentingPaper');

    return Promise.resolve(true);
  }

  async ejectBallotToRear(): Promise<boolean> {
    this.setMockStatus('noPaper');
    // The ballot has left the machine into the ballot box, so any printed
    // contents are gone. Clearing them ensures a subsequently loaded blank
    // sheet scans as blank rather than re-reading the cast ballot.
    this.mockPaperContents = undefined;

    return Promise.resolve(true);
  }

  // @coverage-defer
  calibrate(): Promise<boolean> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  enablePrint(): Promise<boolean> {
    return Promise.resolve(true);
  }

  // @coverage-defer
  disablePrint(): Promise<boolean> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  setMotionUnits(): Promise<USBOutTransferResult> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  setLeftMargin(): Promise<USBOutTransferResult> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  setPrintingAreaWidth(): Promise<USBOutTransferResult> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  setLineSpacing(numMotionUnits: number): Promise<USBOutTransferResult> {
    debug('setLineSpacing called with numMotionUnits: %d', numMotionUnits);
    return Promise.resolve(makeUsbOutTransferResult('ok', 0));
  }

  // @coverage-defer
  setPrintingSpeed(
    printingSpeed: PrintingSpeed
  ): Promise<USBOutTransferResult> {
    debug('setPrintingSpeed called with printingSpeed: %s', printingSpeed);
    return Promise.resolve(makeUsbOutTransferResult('ok', 0));
  }

  // @coverage-defer
  setPrintingDensity(): Promise<USBOutTransferResult> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  setAbsolutePrintPosition(): Promise<USBOutTransferResult> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  setRelativePrintPosition(): Promise<USBOutTransferResult> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  setRelativeVerticalPrintPosition(): Promise<USBOutTransferResult> {
    return Promise.resolve(makeUsbOutTransferResult('ok', 1));
  }

  // @coverage-defer
  bufferChunk(): Promise<USBOutTransferResult> {
    throw new Error('Method not implemented.');
  }

  // @coverage-defer
  printChunk(): Promise<void> {
    return Promise.resolve();
  }

  // @coverage-defer
  print(): Promise<void> {
    throw new Error('Method not implemented.');
  }

  //
  // Mock Helpers:
  //

  getMockStatus(): MockPaperHandlerStatus {
    return this.mockStatus;
  }

  setMockStatus(mockStatus: MockPaperHandlerStatus): void {
    this.mockStatus = mockStatus;
    this.statusRef = {
      ...MOCK_STATUSES_DEFINITIONS[mockStatus],
      optoSensor: this.coverOpen,
    };
  }

  setMockPaperContents(contents?: RgbaImageData): void {
    this.mockPaperContents = contents;
  }

  // @coverage-defer
  isCoverOpen(): boolean {
    return this.coverOpen;
  }

  // @coverage-defer
  setCoverOpen(isOpen: boolean): void {
    this.coverOpen = isOpen;
    this.setMockStatus(this.mockStatus);
  }
}

export function isMockPaperHandler(
  driver?: PaperHandlerDriverInterface
): driver is MockPaperHandlerDriver {
  return driver instanceof MockPaperHandlerDriver;
}
