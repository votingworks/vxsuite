/* oxlint-disable prefer-regex-literals */

import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Settings } from 'luxon';
import { LogEventId, type MockLogger, mockLogger } from '@votingworks/logging';
import { setClock } from './set_clock.ts';
import { execFile } from '../exec.ts';

vi.mock(
  import('../exec.ts'),
  async (importActual): Promise<typeof import('../exec.ts')> => ({
    ...(await importActual()),
    execFile: vi.fn(),
  })
);

const execMock = vi.mocked(execFile);

const actualTimezone = process.env['TZ'];

let logger: MockLogger;

beforeEach(() => {
  execMock.mockClear();
  logger = mockLogger({ fn: vi.fn });
});

// set_clock changes the process's TZ variable so it must be reset
afterEach(() => {
  process.env = {
    ...process.env,
    TZ: actualTimezone,
  };
});

test('setClock works in daylights savings', async () => {
  await setClock({
    isoDatetime: '2020-10-03T15:00Z',
    ianaZone: 'America/Chicago',
    logger,
  });

  expect(execMock).toHaveBeenNthCalledWith(1, 'sudo', [
    expect.stringMatching(
      new RegExp('^/.*/libs/backend/intermediate-scripts/set-clock$')
    ),
    'America/Chicago',
    '2020-10-03 10:00:00',
  ]);
});

test('setClock works in non-daylights savings', async () => {
  await setClock({
    isoDatetime: '2020-11-03T15:00Z',
    ianaZone: 'America/Chicago',
    logger,
  });

  expect(execMock).toHaveBeenNthCalledWith(1, 'sudo', [
    expect.stringMatching(
      new RegExp('^/.*/libs/backend/intermediate-scripts/set-clock$')
    ),
    'America/Chicago',
    '2020-11-03 09:00:00',
  ]);
});

test('setClock sets the process timezone', async () => {
  process.env = {
    ...process.env,
    TZ: 'America/Anchorage',
  };
  expect(process.env['TZ']).toEqual('America/Anchorage');

  await setClock({
    isoDatetime: '2020-11-03T15:00Z',
    ianaZone: 'America/Chicago',
    logger,
  });

  expect(process.env['TZ']).toEqual('America/Chicago');
});

test('setClock bubbles up errors', async () => {
  // standard error is through
  execMock.mockRejectedValueOnce(
    new Error('Failed to set time: Automatic time synchronization is enabled')
  );

  await expect(
    setClock({
      isoDatetime: '2020-11-03T15:00Z',
      ianaZone: 'America/Chicago',
      logger,
    })
  ).rejects.toThrowError(
    'Failed to set time: Automatic time synchronization is enabled'
  );

  // error text is in stderr
  execMock.mockRejectedValueOnce({
    stderr: 'Failed to set time: Automatic time synchronization is enabled',
  });

  await expect(
    setClock({
      isoDatetime: '2020-11-03T15:00Z',
      ianaZone: 'America/Chicago',
      logger,
    })
  ).rejects.toThrowError(
    'Failed to set time: Automatic time synchronization is enabled'
  );
});

test('setClock logs the previous and new clock values', async () => {
  vi.useFakeTimers({ now: new Date('2020-11-01T12:00:00Z') });
  const originalDefaultZone = Settings.defaultZone;
  Settings.defaultZone = 'America/Anchorage';

  await setClock({
    isoDatetime: '2020-11-03T15:00Z',
    ianaZone: 'America/Chicago',
    logger,
  });
  vi.useRealTimers();
  Settings.defaultZone = originalDefaultZone;

  const expectedDetails = {
    previousDatetime: '2020-11-01T03:00:00.000-09:00',
    previousTimezone: 'America/Anchorage',
    newDatetime: '2020-11-03T15:00Z',
    newTimezone: 'America/Chicago',
  } as const;
  expect(logger.logAsCurrentRole).toHaveBeenNthCalledWith(
    1,
    LogEventId.SystemClockChangeInit,
    {
      message: 'User initiated a change to the system clock.',
      ...expectedDetails,
    }
  );
  expect(logger.logAsCurrentRole).toHaveBeenNthCalledWith(
    2,
    LogEventId.SystemClockChangeComplete,
    {
      message: 'User changed the system clock.',
      disposition: 'success',
      ...expectedDetails,
    }
  );
});

test('setClock logs failures', async () => {
  execMock.mockRejectedValueOnce({
    stderr: 'Failed to set time: Automatic time synchronization is enabled',
  });

  await expect(
    setClock({
      isoDatetime: '2020-11-03T15:00Z',
      ianaZone: 'America/Chicago',
      logger,
    })
  ).rejects.toThrowError();

  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.SystemClockChangeComplete,
    expect.objectContaining({
      message:
        'Error changing the system clock: Failed to set time: Automatic time synchronization is enabled',
      disposition: 'failure',
      newDatetime: '2020-11-03T15:00Z',
      newTimezone: 'America/Chicago',
    })
  );
});
