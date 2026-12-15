import { assert, iter, sleep } from '@votingworks/basics';
import makeDebug from 'debug';

import { pdfToImages } from '@votingworks/image-utils/pdf';
import type { GrayImageData } from '@votingworks/types';
import {
  type PaperHandlerDriverInterface,
  type ScanDirection,
  VERTICAL_DOTS_IN_CHUNK,
  getPaperHandlerDriver,
  isMockPaperHandler,
  isPaperAnywhere,
} from './driver/index.ts';
import { imageDataToPaperHandlerChunks } from './printing.ts';

const debug = makeDebug('custom-paper-handler:application-driver');

/**
 * Delay after issuing a reset command.
 * The reset command resolves immediately but the hardware takes about 7
 * seconds to become available again.
 */
export const PAPER_HANDLER_RESET_DELAY_MS = 8_000;

const SCAN_DPI = 72;
const PRINT_DPI = 200;

export async function setDefaults(
  driver: PaperHandlerDriverInterface
): Promise<void> {
  await driver.initializePrinter();
  debug('initialized printer (0x1B 0x40)');
  await driver.setLineSpacing(0);
  debug('set line spacing to 0');
  await driver.setPrintingSpeed('slow');
  debug('set printing speed to slow');
}

export async function printBallotChunks(
  driver: PaperHandlerDriverInterface,
  pdfData: Uint8Array
): Promise<void> {
  debug('+printBallotChunks');
  const enablePrintPromise = driver.enablePrint();
  const pageInfo = await iter(
    pdfToImages(pdfData, { scale: PRINT_DPI / SCAN_DPI })
  ).first();
  // A PDF must have at least 1 page but iter doesn't know this.
  // `pdfData` of length 0 will fail in `pdfToImages`.
  assert(pageInfo);
  assert(
    pageInfo.pageCount === 1,
    `Unexpected page count ${pageInfo.pageCount}`
  );
  const { page } = pageInfo;

  // TODO: Might be cleaner to move the image chunking below into the
  // libs/custom-paper-handler layer, so we can hae a common
  // `printPage(ImageData)` for both the real and mock paper handlers. Branching
  // here in the interest of time.
  if (isMockPaperHandler(driver)) {
    driver.setMockPaperContents(page);
    return;
  }

  const customChunkedBitmaps = imageDataToPaperHandlerChunks(page);

  await enablePrintPromise;
  let dotsSkipped = 0;
  for (const customChunkedBitmap of customChunkedBitmaps) {
    if (customChunkedBitmap.data.byteLength === 0) {
      dotsSkipped += VERTICAL_DOTS_IN_CHUNK;
    } else {
      if (dotsSkipped) {
        await driver.setRelativeVerticalPrintPosition(dotsSkipped * 2); // assuming default vertical units, 1 / 408 units
        dotsSkipped = 0;
      }
      await driver.printChunk(customChunkedBitmap);
    }
  }
  debug(
    '-printBallotChunks. Completed printing %d chunks total',
    customChunkedBitmaps.length
  );
}

export async function scanSheet(
  driver: PaperHandlerDriverInterface,
  direction: ScanDirection
): Promise<GrayImageData> {
  const status = await driver.getPaperHandlerStatus();
  // Scan can happen from loaded or parked state. If the paper is not loaded or parked
  // it means the voter may have taken the paper out of the infeed
  if (!isPaperAnywhere(status)) {
    throw new Error('Paper has been removed');
  }

  debug(`scanning sheet [direction: ${direction}]`);
  await driver.setScanDirection(direction);
  return driver.scanAndCrop();
}

export async function loadAndParkPaper(
  driver: PaperHandlerDriverInterface
): Promise<void> {
  await driver.loadPaper();
  await driver.parkPaper();
}

export async function resetAndReconnect(
  oldDriver: PaperHandlerDriverInterface,
  resetDelay: number = PAPER_HANDLER_RESET_DELAY_MS
): Promise<PaperHandlerDriverInterface> {
  if (isMockPaperHandler(oldDriver)) {
    return oldDriver;
  }

  await oldDriver.resetScan();
  // resetScan() command resolves with success as soon as the command is received, not when the command completes.
  // It actually takes ~7 seconds to complete, so we force the state machine to stay in this state until it's done.
  // TODO can we transition in the state machine using printer state instead of waiting a fixed time?
  await sleep(resetDelay);
  await oldDriver.disconnect();
  debug('Getting new driver');
  const newDriver = await getPaperHandlerDriver();
  assert(newDriver, 'Could not create new paper handler driver');
  await setDefaults(newDriver);
  return newDriver;
}
