// @coverage-defer-file
import type { Optional } from '@votingworks/basics';
import type { PaperHandlerDriverInterface } from './driver_interface.ts';
import { PaperHandlerDriver, getPaperHandlerWebDevice } from './driver.ts';
import { MaxPrintWidthDots } from './constants.ts';

interface GetPaperHandlerDriverProps {
  maxPrintWidth: MaxPrintWidthDots;
}

export async function getPaperHandlerDriver(
  { maxPrintWidth }: GetPaperHandlerDriverProps = {
    maxPrintWidth: MaxPrintWidthDots.BMD_155,
  }
): Promise<Optional<PaperHandlerDriverInterface>> {
  const paperHandlerWebDevice = await getPaperHandlerWebDevice();
  if (!paperHandlerWebDevice) {
    return;
  }

  const paperHandlerDriver = new PaperHandlerDriver(
    paperHandlerWebDevice,
    maxPrintWidth
  );
  await paperHandlerDriver.connect();

  return paperHandlerDriver;
}
