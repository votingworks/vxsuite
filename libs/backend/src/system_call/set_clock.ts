import { DateTime } from 'luxon';
import { LogEventId, type Logger } from '@votingworks/logging';
import { execFile } from '../exec.ts';
import { intermediateScript } from '../intermediate_scripts.ts';

/**
 * Parameters for the `setClock` function.
 */
export interface SetClockParams {
  isoDatetime: string;
  ianaZone: string;
}

function toStandardError(err: unknown): Error {
  const error = err as Error;
  if ('stderr' in error) {
    return new Error((error as unknown as { stderr: string }).stderr);
  }
  return error;
}

/**
 * Sets the system clock.
 */
export async function setClock({
  isoDatetime,
  ianaZone,
  logger,
}: SetClockParams & { logger: Logger }): Promise<void> {
  const previous = DateTime.now();
  const clockChangeDetails = {
    previousDatetime: previous.toISO(),
    previousTimezone: previous.zoneName,
    newDatetime: isoDatetime,
    newTimezone: ianaZone,
  } as const;

  await logger.logAsCurrentRole(LogEventId.SystemClockChangeInit, {
    message: 'User initiated a change to the system clock.',
    ...clockChangeDetails,
  });

  try {
    const datetimeString = DateTime.fromISO(isoDatetime, {
      zone: ianaZone,
    }).toFormat('yyyy-LL-dd TT');
    await execFile('sudo', [
      intermediateScript('set-clock'),
      ianaZone,
      datetimeString,
    ]);
    process.env['TZ'] = ianaZone;
  } catch (err) {
    const error = toStandardError(err);
    await logger.logAsCurrentRole(LogEventId.SystemClockChangeComplete, {
      message: `Error changing the system clock: ${error.message}`,
      disposition: 'failure',
      ...clockChangeDetails,
    });
    throw error;
  }

  await logger.logAsCurrentRole(LogEventId.SystemClockChangeComplete, {
    message: 'User changed the system clock.',
    disposition: 'success',
    ...clockChangeDetails,
  });
}
