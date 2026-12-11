import { beforeEach, expect, type MockedFunction, test, vi } from 'vitest';
import { BaseLogger, LogSource } from '@votingworks/logging';
import { HmpbBallotPaperSize } from '@votingworks/types';
import type { ChildProcess } from 'node:child_process';
import { type Device, isDeviceAttached } from '@votingworks/backend';
import { err, ok, sleep } from '@votingworks/basics';
import { mockChildProcess } from '@votingworks/test-utils';
import {
  EXPECTED_IMPRINTER_UNATTACHED_ERROR,
  FUJITSU_VENDOR_ID,
  FujitsuScanner,
  ScannerMode,
} from './fujitsu_scanner.ts';
import { streamExecFile } from './exec.ts';

vi.mock(import('@votingworks/backend'), async (importActual) => ({
  ...(await importActual()),
  isDeviceAttached: vi.fn(),
}));

const isDeviceAttachedMock = vi.mocked(isDeviceAttached);

vi.mock(import('./exec.ts'));

beforeEach(() => {
  vi.clearAllMocks();
});

const exec = streamExecFile as unknown as MockedFunction<
  (file: string, args: readonly string[]) => ChildProcess
>;

test('fujitsu scanner cannot eject double feeds', () => {
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });
  expect(scanner.canEjectDoubleFeeds()).toEqual(false);
});

test('fujitsu scanner calls scanimage with fujitsu device type', async () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  exec.mockReturnValueOnce(scanimage);
  const sheets = scanner.startBatch();

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  scanimage.stdout.append('/tmp/image-0001.png\n');
  scanimage.stdout.append('/tmp/image-0002.png\n');
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--device-name', 'fujitsu'])
  );

  scanimage.emit('exit', 0, null);
  await expect(sheets.scanSheet()).resolves.toEqual(
    ok({
      frontPath: '/tmp/image-0001.png',
      backPath: '/tmp/image-0002.png',
    })
  );
  await expect(sheets.scanSheet()).resolves.toEqual(ok(undefined));
});

test('fujitsu scanner returns ballot audit id on scans when imprinting', async () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  exec.mockReturnValueOnce(scanimage);
  const sheets = scanner.startBatch({
    imprintIdPrefix: 'b28733b5-dc01-4901-b433-ea179942993b_1',
  });

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  scanimage.stdout.append('/tmp/image-0001.png\n');
  scanimage.stdout.append('/tmp/image-0002.png\n');
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--device-name', 'fujitsu'])
  );

  scanimage.emit('exit', 0, null);
  await expect(sheets.scanSheet()).resolves.toEqual(
    ok({
      frontPath: '/tmp/image-0001.png',
      backPath: '/tmp/image-0002.png',
      ballotAuditId: 'b28733b5-dc01-4901-b433-ea179942993b_1_0000',
    })
  );
  await expect(sheets.scanSheet()).resolves.toEqual(ok(undefined));
});

test('fujitsu scanner can scans with expected params on letter size election', () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  exec.mockReturnValueOnce(scanimage);
  scanner.startBatch({ pageSize: HmpbBallotPaperSize.Letter });

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining([
      '--page-width',
      '266.7',
      '--page-height',
      '336.55',
      '--bgcolor=black',
    ])
  );
});

test('fujitsu scanner can scan with expected params on legal size election', () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  exec.mockReturnValueOnce(scanimage);
  scanner.startBatch({ pageSize: HmpbBallotPaperSize.Legal });

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining([
      '--page-width',
      '266.7',
      '--page-height',
      '361.95',
      '--bgcolor=black',
    ])
  );
});

test('fujitsu scanner can scan with expected params on 22" size election', () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  exec.mockReturnValueOnce(scanimage);
  scanner.startBatch({ pageSize: HmpbBallotPaperSize.Custom22 });

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining([
      '--page-width',
      '266.7',
      '--page-height',
      '565.15',
      '--bgcolor=black',
    ])
  );
});

test('fujitsu scanner does not specify a mode by default', () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  exec.mockReturnValueOnce(scanimage);
  scanner.startBatch();

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  expect(exec).not.toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--mode'])
  );
});

test('fujitsu scanner does not imprint by default', () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  exec.mockReturnValueOnce(scanimage);
  scanner.startBatch();

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  expect(exec).not.toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--endorser=yes'])
  );
  expect(exec).not.toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--endorser-string'])
  );
});

test('fujitsu scanner does imprint as expected when given an imprint ID prefix', () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  exec.mockReturnValueOnce(scanimage);
  scanner.startBatch({
    imprintIdPrefix: 'TEST-BATCH-ID',
  });

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--endorser=yes'])
  );

  // Prefix is under the 34-char limit, so it is used as-is
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--endorser-string', 'TEST-BATCH-ID_%04ud'])
  );
});

test('fujitsu scanner shortens UUID imprint prefix to first and last segments when it exceeds the limit', () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  // UUID plus chunk suffix is 38 chars, which exceeds the 34-char limit, so it is shortened
  // to the first and last hyphen-separated segments
  exec.mockReturnValueOnce(scanimage);
  scanner.startBatch({
    imprintIdPrefix: 'b28733b5-dc01-4901-b433-ea179942993b_1',
  });

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining([
      '--endorser-string',
      'b28733b5-ea179942993b_1_%04ud',
    ])
  );
});

test('fujitsu scanner passes through imprint prefix unchanged when it has no hyphens', () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  exec.mockReturnValueOnce(scanimage);
  scanner.startBatch({ imprintIdPrefix: 'SIMPLEBATCH' });

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--endorser-string', 'SIMPLEBATCH_%04ud'])
  );
});

test('fujitsu scanner truncates imprint prefix to fit within endorser string limit', () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  // 40-char prefix with no hyphens — truncated to 34 chars to leave room for '_%04ud'
  const longPrefix = 'A'.repeat(40);
  exec.mockReturnValueOnce(scanimage);
  scanner.startBatch({ imprintIdPrefix: longPrefix });

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--endorser-string', `${'A'.repeat(34)}_%04ud`])
  );
});

test('fujitsu scanner can scan with lineart mode', () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
    mode: ScannerMode.Lineart,
  });

  exec.mockReturnValueOnce(scanimage);
  scanner.startBatch();

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--mode', 'lineart'])
  );
});

test('fujitsu scanner can scan with gray mode', () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
    mode: ScannerMode.Gray,
  });

  exec.mockReturnValueOnce(scanimage);
  scanner.startBatch();

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--mode', 'gray'])
  );
});

test('fujitsu scanner can scan with color mode', () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
    mode: ScannerMode.Color,
  });

  exec.mockReturnValueOnce(scanimage);
  scanner.startBatch();

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--mode', 'color'])
  );
});

test('fujitsu scanner requests two images at a time from scanimage', async () => {
  const scanimage = mockChildProcess();
  const stdinWrite = vi.spyOn(scanimage.stdin, 'write');
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  exec.mockReturnValueOnce(scanimage);
  const sheets = scanner.startBatch();

  scanimage.stderr.append(
    [
      'Scanning infinity pages, incrementing by 1, numbering from 1\n',
      'Place document no. 1 on the scanner.\n',
      'Press <RETURN> to continue.\n',
      'Press Ctrl + D to terminate.\n',
    ].join('')
  );
  // scanimage.stdout.append('/tmp/image-0001.png\n')
  // scanimage.stdout.append('/tmp/image-0002.png\n')
  expect(exec).toHaveBeenCalledWith(
    'scanimage',
    expect.arrayContaining(['--device-name', 'fujitsu'])
  );

  expect(stdinWrite).not.toHaveBeenCalled();
  const sheetPromise = sheets.scanSheet();
  expect(stdinWrite).toHaveBeenCalledWith('\n\n');

  scanimage.stdout.append('/tmp/front.png\n');
  scanimage.stdout.append('/tmp/back.png\n');
  await expect(sheetPromise).resolves.toEqual(
    ok({
      frontPath: '/tmp/front.png',
      backPath: '/tmp/back.png',
    })
  );
});

test('fujitsu scanner ends the scanimage process on generator return', async () => {
  const scanimage = mockChildProcess();
  const stdinEnd = vi.spyOn(scanimage.stdin, 'end');
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });
  exec.mockReturnValueOnce(scanimage);
  const sheets = scanner.startBatch();

  // we haven't already ended it…
  expect(stdinEnd).not.toHaveBeenCalled();

  // tell `scanimage` to exit
  const ending = sheets.endBatch();
  expect(stdinEnd).toHaveBeenCalledTimes(1);
  scanimage.emit('exit', 0, null);
  await ending;

  // ending the batch again does nothing
  await sheets.endBatch();
  expect(stdinEnd).toHaveBeenCalledTimes(1);
});

function settlesBeforeNextMacrotask(
  promise: Promise<unknown>
): Promise<boolean> {
  return Promise.race([
    promise.then(() => true),
    new Promise<boolean>((resolve) => {
      setImmediate(() => resolve(false));
    }),
  ]);
}

test('fujitsu scanner endBatch waits for the scanimage process to exit', async () => {
  const scanimage = mockChildProcess();
  exec.mockReturnValueOnce(scanimage);
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });
  const sheets = scanner.startBatch();

  const ending = sheets.endBatch();
  expect(await settlesBeforeNextMacrotask(ending)).toEqual(false);

  scanimage.emit('exit', 0, null);
  await ending;
});

test('fujitsu scanner endBatch resolves when the scanimage process has already exited', async () => {
  const scanimage = mockChildProcess();
  exec.mockReturnValueOnce(scanimage);
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });
  const sheets = scanner.startBatch();

  scanimage.emit('exit', 0, null);
  expect(await settlesBeforeNextMacrotask(sheets.endBatch())).toEqual(true);
});

test.each([
  { exitCode: 6, code: 'jammed' },
  { exitCode: 8, code: 'cover_open' },
  { exitCode: 1, code: 'scan_failed' },
  { exitCode: null, code: 'scan_failed' },
] as const)(
  'fujitsu scanner reports $code when scanimage exits with code $exitCode',
  async ({ exitCode, code }) => {
    const scanimage = mockChildProcess();
    exec.mockReturnValueOnce(scanimage);
    const scanner = new FujitsuScanner({
      logger: new BaseLogger(LogSource.VxScanService),
    });
    const sheets = scanner.startBatch();

    scanimage.emit('exit', exitCode, null);
    expect(await sheets.scanSheet()).toEqual(
      err({ code, message: `scanimage exited with code=${exitCode}` })
    );
  }
);

test('fujitsu scanner reports an empty tray when scanimage exits with SANE_STATUS_NO_DOCS', async () => {
  const scanimage = mockChildProcess();
  exec.mockReturnValueOnce(scanimage);
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });
  const sheets = scanner.startBatch();

  scanimage.emit('exit', 7, null);
  expect(await sheets.scanSheet()).toEqual(ok(undefined));
});

test('attached based on detected USB devices', () => {
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  isDeviceAttachedMock.mockReturnValue(true);
  expect(scanner.isAttached()).toEqual(true);

  isDeviceAttachedMock.mockReturnValue(false);
  expect(scanner.isAttached()).toEqual(false);

  const isDeviceFn = isDeviceAttachedMock.mock.calls[0]![0];

  expect(
    isDeviceFn({
      deviceDescriptor: {
        idVendor: FUJITSU_VENDOR_ID,
      },
    } as unknown as Device)
  ).toEqual(true);

  expect(
    isDeviceFn({
      deviceDescriptor: {
        idVendor: 0x0000,
      },
    } as unknown as Device)
  ).toEqual(false);
});

test('fujitsu scanner calls scanimage to determine if imprinter is attached', async () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  exec.mockReturnValueOnce(scanimage);
  const isImprinterDetectedPromise = scanner.isImprinterDetected();
  scanimage.emit('close', 0, null);
  await expect(isImprinterDetectedPromise).resolves.toEqual(true);
});

test('fujitsu scanner calls scanimage to determine if imprinter is attached handles unattached state as expected', async () => {
  const scanimage = mockChildProcess();
  const scanner = new FujitsuScanner({
    logger: new BaseLogger(LogSource.VxScanService),
  });

  exec.mockReturnValueOnce(scanimage);
  const isImprinterDetectedPromise = scanner.isImprinterDetected();
  const chunks = [
    'some text\n',
    // intentionally split the error message across chunks
    EXPECTED_IMPRINTER_UNATTACHED_ERROR.slice(0, 10),
    EXPECTED_IMPRINTER_UNATTACHED_ERROR.slice(10),
    '\n',
    'some more text\n',
  ];

  for (const chunk of chunks) {
    scanimage.stderr.append(chunk);
  }

  // ensure we don't resolve until the process has exited
  let hasResolved = false;
  void isImprinterDetectedPromise.then(() => {
    hasResolved = true;
  });
  await sleep(10);
  expect(hasResolved).toEqual(false);
  scanimage.emit('close', 0, null);

  // now we should have resolved
  await expect(isImprinterDetectedPromise).resolves.toEqual(false);
  expect(hasResolved).toEqual(true);
});
