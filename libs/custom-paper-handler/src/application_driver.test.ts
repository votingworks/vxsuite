import { beforeEach, expect, test, vi } from 'vitest';
import { Buffer } from 'node:buffer';
import { createGrayImageData } from '@votingworks/image-utils';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import { renderBmdBallotFixture } from '@votingworks/bmd-ballot-fixtures';
import {
  loadAndParkPaper,
  printBallotChunks,
  resetAndReconnect,
  scanSheet,
} from './application_driver.ts';
import {
  DEFAULT_PAPER_HANDLER_STATUS,
  type MinimalWebUsbDevice,
  PaperHandlerDriver,
  VERTICAL_DOTS_IN_CHUNK,
  getPaperHandlerDriver,
  type PaperHandlerStatus,
  isPaperAnywhere,
  MockPaperHandlerDriver,
  isMockPaperHandler,
  MaxPrintWidthDots,
} from './driver/index.ts';
import { imageDataToPaperHandlerChunks } from './printing.ts';

const electionGeneralDefinition = readElectionGeneralDefinition();

vi.mock(import('./driver/index.ts'));
vi.mock(import('./printing.ts'));

let driver: PaperHandlerDriver;
let webDevice: MinimalWebUsbDevice;

beforeEach(() => {
  webDevice = {
    open: vi.fn(),
    close: vi.fn(),
    transferOut: vi.fn(),
    transferIn: vi.fn(),
    claimInterface: vi.fn(),
    selectConfiguration: vi.fn(),
  };
  driver = new PaperHandlerDriver(webDevice, MaxPrintWidthDots.BMD_155);
});

test('print ballot', async () => {
  // Valid test ballot in pdf format. We need to supply real data so
  // printBallot won't error when calling pdfToImages, but this data
  // doesn't impact assertions in this test.
  const pdfData = await renderBmdBallotFixture({
    electionDefinition: electionGeneralDefinition,
    frontPageOnly: true,
  });

  // Nonsensical test data but it's enough to make the assertions we need.
  // This data shouldn't be treated as a realistic representation
  vi.mocked(imageDataToPaperHandlerChunks).mockReturnValue([
    {
      width: 0,
      data: Buffer.of(),
    },
    {
      width: 1,
      data: Buffer.of(1),
    },
    {
      width: 1,
      data: Buffer.of(0),
    },
  ]);

  await printBallotChunks(driver, pdfData);

  // Setup and data conversion functions that are called no matter what
  expect(driver.enablePrint).toHaveBeenCalledTimes(1);
  expect(imageDataToPaperHandlerChunks).toHaveBeenCalled();

  // Assert because the test data includes an empty chunk
  expect(driver.setRelativeVerticalPrintPosition).toHaveBeenCalledTimes(1);
  expect(driver.setRelativeVerticalPrintPosition).toHaveBeenCalledWith(
    VERTICAL_DOTS_IN_CHUNK * 2
  );

  // Called once for each nonempty chunk
  expect(driver.printChunk).toHaveBeenCalledTimes(2);
});

test('printBallotChunks errors when too many pages of data', async () => {
  const pdfData = await renderBmdBallotFixture({
    electionDefinition: electionGeneralDefinition,
  });

  await expect(printBallotChunks(driver, pdfData)).rejects.toThrow(
    'Unexpected page count 2'
  );
});

test('printBallotChunks puts the page into a mock driver', async () => {
  const pdfData = await renderBmdBallotFixture({
    electionDefinition: electionGeneralDefinition,
    frontPageOnly: true,
  });
  const mockDriver = new MockPaperHandlerDriver();
  vi.mocked(isMockPaperHandler).mockReturnValueOnce(true);

  await printBallotChunks(mockDriver, pdfData);

  expect(mockDriver.setMockPaperContents).toHaveBeenCalledTimes(1);
  expect(imageDataToPaperHandlerChunks).not.toHaveBeenCalled();
});

test('scanSheet success', async () => {
  const status: PaperHandlerStatus = {
    ...DEFAULT_PAPER_HANDLER_STATUS,
    parkSensor: true,
  };
  vi.mocked(driver.getPaperHandlerStatus).mockResolvedValue(status);
  vi.mocked(isPaperAnywhere).mockReturnValue(true);

  const image = createGrayImageData(1, 1);
  vi.mocked(driver.scanAndCrop).mockResolvedValue(image);

  expect(await scanSheet(driver, 'backward')).toEqual(image);

  expect(driver.getPaperHandlerStatus).toHaveBeenCalledTimes(1);
  expect(driver.setScanDirection).toHaveBeenCalledWith('backward');
  expect(driver.scanAndCrop).toHaveBeenCalledTimes(1);
});

test('scanSheet errors when no paper', async () => {
  vi.mocked(isPaperAnywhere).mockReturnValue(false);

  await expect(scanSheet(driver, 'backward')).rejects.toThrow(
    'Paper has been removed'
  );
});

test('resetAndReconnect', async () => {
  const delay = 1;
  const newMockDriver = new PaperHandlerDriver(
    webDevice,
    MaxPrintWidthDots.BMD_155
  );
  vi.mocked(getPaperHandlerDriver).mockResolvedValue(newMockDriver);

  await resetAndReconnect(driver, delay);

  expect(driver.resetScan).toHaveBeenCalledTimes(1);
  expect(driver.disconnect).toHaveBeenCalledTimes(1);
  expect(getPaperHandlerDriver).toHaveBeenCalledTimes(1);
  expect(newMockDriver.initializePrinter).toHaveBeenCalledTimes(1);
  expect(newMockDriver.setLineSpacing).toHaveBeenCalledTimes(1);
  expect(newMockDriver.setLineSpacing).toHaveBeenCalledWith(0);
  expect(newMockDriver.setPrintingSpeed).toHaveBeenCalledTimes(1);
  expect(newMockDriver.setPrintingSpeed).toHaveBeenCalledWith('slow');
});

test('resetAndReconnect - is no-op for mock driver', async () => {
  const mockDriver = new MockPaperHandlerDriver();
  vi.mocked(isMockPaperHandler).mockReturnValue(true);

  expect(await resetAndReconnect(mockDriver)).toEqual(mockDriver);
  expect(vi.mocked(getPaperHandlerDriver)).not.toHaveBeenCalled();
});

test('loadAndParkPaper', async () => {
  await loadAndParkPaper(driver);
  expect(driver.loadPaper).toHaveBeenCalled();
  expect(driver.parkPaper).toHaveBeenCalled();
});
