import { afterEach, expect, test, vi } from 'vitest';
import { err, iter, ok } from '@votingworks/basics';
import { Buffer } from 'node:buffer';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { makeTemporaryDirectory } from '@votingworks/fixtures';
import { openRegularFileForWriting } from '@votingworks/fs';
import { UsbPartitionMountpointSchema } from '@votingworks/usb-drive';
import { createMockUsbDrive } from '@votingworks/usb-drive/mocks';
import { Exporter, type ExportDataResult } from './exporter.ts';
import { execFile } from './exec.ts';

vi.mock(
  import('./exec.ts'),
  async (importActual): Promise<typeof import('./exec.ts')> => ({
    ...(await importActual()),
    execFile: vi.fn(),
  })
);

vi.mock(
  import('node:fs/promises'),
  async (importActual): Promise<typeof import('node:fs/promises')> => {
    const actual = await importActual();
    return {
      ...actual,
      lstat: vi.fn(actual.lstat) as unknown as typeof actual.lstat,
      mkdir: vi.fn(actual.mkdir) as unknown as typeof actual.mkdir,
      mkdtemp: vi.fn(actual.mkdtemp) as unknown as typeof actual.mkdtemp,
      rm: vi.fn(actual.rm) as unknown as typeof actual.rm,
    };
  }
);

vi.mock(
  import('@votingworks/fs'),
  async (importActual): Promise<typeof import('@votingworks/fs')> => {
    const actual = await importActual();
    return {
      ...actual,
      openRegularFileForWriting: vi.fn(actual.openRegularFileForWriting),
    };
  }
);

const mockUsbDrive = createMockUsbDrive();
const { usbDrive } = mockUsbDrive;

const exporter = new Exporter({
  allowedExportPatterns: ['/tmp/**'],
  usbDrive,
});

afterEach(() => {
  mockUsbDrive.assertComplete();
});

test('exportData with string', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  const result = await exporter.exportData(path, 'bar');
  expect(result).toEqual(ok([path]));
  expect(await readFile(path, 'utf-8')).toEqual('bar');
});

test('exportData replaces an existing file only after the source completes', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  await writeFile(path, 'original');

  const result = await exporter.exportData(
    path,
    (async function* source() {
      yield 'replacement';
      expect(await readFile(path, 'utf-8')).toEqual('original');
      yield ' complete';
    })()
  );

  expect(result).toEqual(ok([path]));
  expect(await readFile(path, 'utf-8')).toEqual('replacement complete');
  expect(await readdir(tmpDir)).toEqual(['test.txt']);
});

test.each([false, true])(
  'exportData preserves the destination on failure (existing: %s)',
  async (existing) => {
    const tmpDir = makeTemporaryDirectory();
    const path = join(tmpDir, 'test.txt');
    if (existing) {
      await writeFile(path, 'original');
    }

    const result = await exporter.exportData(
      path,
      (async function* source() {
        yield 'partial';
        // Let the pipeline start writing before the source fails.
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
        throw new Error('write failed');
      })()
    );

    expect(result).toEqual(
      err({
        type: 'file-system-error',
        message: `Unable to write ${path}: write failed`,
      })
    );
    if (existing) {
      expect(await readFile(path, 'utf-8')).toEqual('original');
    }
    expect(await readdir(tmpDir)).toEqual(existing ? ['test.txt'] : []);
  }
);

test('exportData with Buffer', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  const result = await exporter.exportData(path, Buffer.of(1, 2, 3));
  expect(result).toEqual(ok([path]));
  expect(await readFile(path)).toEqual(Buffer.of(1, 2, 3));
});

test('exportData with Uint8Array', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  const result = await exporter.exportData(path, Uint8Array.of(1, 2, 3));
  expect(result).toEqual(ok([path]));
  expect(await readFile(path)).toEqual(Buffer.of(1, 2, 3));
});

test('exportData relative path', async () => {
  expect((await exporter.exportData('test.txt', 'bar')).err()?.message).toMatch(
    /Path must be absolute/
  );
});

test('exportData disallowed path', async () => {
  expect(
    (await exporter.exportData('/etc/passwd', 'bar')).err()?.message
  ).toMatch(/Path is not allowed/);
});

test('exportData path escaping the allowed patterns with ..', async () => {
  expect(
    (await exporter.exportData('/tmp/../etc/passwd', 'bar')).err()?.message
  ).toMatch(/Path is not allowed/);
});

test('exportData path whose .. segments resolve back inside an allowed pattern', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'subdir', '..', 'test.txt');
  const result = await exporter.exportData(path, 'bar');
  expect(result).toEqual(ok([join(tmpDir, 'test.txt')]));
  expect(await readFile(join(tmpDir, 'test.txt'), 'utf-8')).toEqual('bar');
});

test('exportData with iterable', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  const result = await exporter.exportData(path, ['foo', 'bar']);
  expect(result).toEqual(ok([path]));
  expect(await readFile(path, 'utf-8')).toEqual('foobar');
});

test('exportData with async iterable', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  const result = await exporter.exportData(path, iter(['foo', 'bar']).async());
  expect(result).toEqual(ok([path]));
  expect(await readFile(path, 'utf-8')).toEqual('foobar');
});

test('exportData with stream', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  const result = await exporter.exportData(
    path,
    Readable.from(Buffer.of(1, 2, 3))
  );
  expect(result).toEqual(ok([path]));
  expect(await readFile(path)).toEqual(Buffer.of(1, 2, 3));
});

test('exportData with empty string', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  const result = await exporter.exportData(path, '');
  expect(result).toEqual(ok([path]));
  expect(await readFile(path)).toEqual(Buffer.of());
});

test('exportData with empty stream', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  const result = await exporter.exportData(path, Readable.from([]));
  expect(result).toEqual(ok([path]));
  expect(await readFile(path)).toEqual(Buffer.of());
});

test.runIf(existsSync('/dev/null'))(
  'exportData to a device is not a regular file',
  async () => {
    const exporterAllowingDev = new Exporter({
      allowedExportPatterns: ['/dev/**'],
      usbDrive,
    });
    const result = await exporterAllowingDev.exportData('/dev/null', 'bar');
    expect(result).toEqual<ExportDataResult>(
      err({
        type: 'file-system-error',
        message: expect.stringContaining('Path is not a regular file'),
      })
    );
  }
);

test('exportData to a FIFO fails instead of blocking', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'fifo');
  execFileSync('mkfifo', [path]);
  const result = await exporter.exportData(path, 'bar');
  expect(result).toEqual<ExportDataResult>(
    err({
      type: 'file-system-error',
      message: expect.stringContaining('Path is not a regular file'),
    })
  );
});

test('exportData to a directory is not a regular file', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'dir');
  await mkdir(path);
  const result = await exporter.exportData(path, 'bar');
  expect(result).toEqual<ExportDataResult>(
    err({
      type: 'file-system-error',
      message: expect.stringContaining('Path is not a regular file'),
    })
  );
});

test('exportData that cannot inspect the destination is a file system error', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  vi.mocked(lstat).mockRejectedValueOnce(
    Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
  );
  const result = await exporter.exportData(path, 'bar');
  expect(result).toEqual<ExportDataResult>(
    err({
      type: 'file-system-error',
      message: `Unable to inspect ${path}: EACCES: permission denied`,
    })
  );
  expect(await readdir(tmpDir)).toEqual([]);
});

test('exportData that cannot create the destination directory on a read-only file system is a file system error', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'reports', 'test.txt');
  vi.mocked(mkdir).mockRejectedValueOnce(
    Object.assign(new Error('ENOENT: no such file or directory, mkdir'), {
      code: 'ENOENT',
    })
  );
  const result = await exporter.exportData(path, 'bar');
  expect(result).toEqual<ExportDataResult>(
    err({
      type: 'file-system-error',
      message: `Unable to create directory for ${path}: ENOENT: no such file or directory, mkdir (the file system may be read-only)`,
    })
  );
  expect(await readdir(tmpDir)).toEqual([]);
});

test('exportData that is denied creating the destination directory is a file system error', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'reports', 'test.txt');
  vi.mocked(mkdir).mockRejectedValueOnce(
    Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
  );
  const result = await exporter.exportData(path, 'bar');
  expect(result).toEqual<ExportDataResult>(
    err({
      type: 'file-system-error',
      message: `Unable to create directory for ${path}: EACCES: permission denied`,
    })
  );
});

test('exportData that cannot create its temporary directory is a file system error', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  vi.mocked(mkdtemp).mockRejectedValueOnce(
    Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' })
  );
  const result = await exporter.exportData(path, 'bar');
  expect(result).toEqual<ExportDataResult>(
    err({
      type: 'file-system-error',
      message: `Unable to create temporary directory for ${path}: EROFS: read-only file system`,
    })
  );
  expect(await readdir(tmpDir)).toEqual([]);
});

test('exportData whose temporary file is not a regular file is a file system error', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  vi.mocked(openRegularFileForWriting).mockResolvedValueOnce(
    err({ type: 'NotRegularFile' })
  );
  const result = await exporter.exportData(path, 'bar');
  expect(result).toEqual<ExportDataResult>(
    err({
      type: 'file-system-error',
      message: `Path is not a regular file: ${path}`,
    })
  );
  expect(await readdir(tmpDir)).toEqual([]);
});

test('exportData whose temporary file cannot be opened is a file system error', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  vi.mocked(openRegularFileForWriting).mockResolvedValueOnce(
    err({ type: 'OpenFileError', error: new Error('EROFS: read-only') })
  );
  const result = await exporter.exportData(path, 'bar');
  expect(result).toEqual<ExportDataResult>(
    err({
      type: 'file-system-error',
      message: `Unable to open ${path} for writing: EROFS: read-only`,
    })
  );
  expect(await readdir(tmpDir)).toEqual([]);
});

test('exportData with a failing write is a file system error', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  const result = await exporter.exportData(
    path,
    Readable.from(
      (function* failingSource() {
        yield 'partial';
        throw new Error('EFBIG: file too large');
      })()
    )
  );
  expect(result).toEqual<ExportDataResult>(
    err({
      type: 'file-system-error',
      message: expect.stringContaining('EFBIG'),
    })
  );
});

test('exportData with a failing write and a failing cleanup is a file system error', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  vi.mocked(rm).mockRejectedValueOnce(
    Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' })
  );
  const result = await exporter.exportData(
    path,
    Readable.from(
      (function* failingSource() {
        yield 'partial';
        throw new Error('EIO: i/o error');
      })()
    )
  );
  expect(result).toEqual<ExportDataResult>(
    err({
      type: 'file-system-error',
      message: `Unable to write ${path}: EIO: i/o error`,
    })
  );
});

test('exportData succeeds when only the cleanup fails', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'test.txt');
  vi.mocked(rm).mockRejectedValueOnce(
    Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })
  );
  const result = await exporter.exportData(path, 'bar');
  expect(result).toEqual<ExportDataResult>(ok([path]));
  expect(await readFile(path, 'utf-8')).toEqual('bar');
});

test('exportData with a symbolic link', async () => {
  const tmpDir = makeTemporaryDirectory();
  const existingPath = join(tmpDir, 'test.txt');
  const linkPath = join(tmpDir, 'test-link.txt');
  await writeFile(existingPath, 'bar');
  await symlink(existingPath, linkPath);
  const result = await exporter.exportData(linkPath, 'bar');
  expect(result).toEqual<ExportDataResult>(
    err({
      type: 'permission-denied',
      message: expect.stringContaining('Path must not contain symbolic links'),
    })
  );
});

test('exportDataToUsbDrive with no drives', async () => {
  usbDrive.status.expectCallWith().resolves({ status: 'no_drive' });
  const result = await exporter.exportDataToUsbDrive(
    'bucket',
    'test.txt',
    'bar'
  );
  expect(result.err()?.message).toMatch(/No USB drive found/);
  expect(vi.mocked(execFile)).not.toHaveBeenCalled();
});

test('exportData destroys a stream it does not write', async () => {
  const data = Readable.from('bar');
  expect(await exporter.exportData('/etc/passwd', data)).toEqual(
    err({
      type: 'permission-denied',
      message: 'Path is not allowed: /etc/passwd',
    })
  );
  expect(data.destroyed).toEqual(true);
});

test('exportDataToUsbDrive with no drives destroys the stream', async () => {
  usbDrive.status.expectCallWith().resolves({ status: 'no_drive' });
  const data = Readable.from('bar');
  const result = await exporter.exportDataToUsbDrive(
    'bucket',
    'test.txt',
    data
  );
  expect(result).toEqual(
    err({ type: 'missing-usb-drive', message: 'No USB drive found' })
  );
  expect(data.destroyed).toEqual(true);
});

test('exportDataToUsbDrive with a size that does not fit destroys the stream', async () => {
  const tmpDir = makeTemporaryDirectory();
  usbDrive.status.expectCallWith().resolves({
    status: 'mounted',
    fstype: 'exfat',
    mountpoint: UsbPartitionMountpointSchema.decode(tmpDir),
    totalBytes: 2 ** 20,
    availableBytes: 2 ** 20,
  });
  const data = Readable.from('bar');
  const result = await exporter.exportDataToUsbDrive(
    'bucket',
    'test.txt',
    data,
    { size: 2 ** 20 }
  );
  expect(result.err()?.type).toEqual('insufficient-space');
  expect(data.destroyed).toEqual(true);
});

test('exportDataToUsbDrive happy path', async () => {
  const tmpDir = makeTemporaryDirectory();
  const path = join(tmpDir, 'bucket/test.txt');
  usbDrive.status.expectCallWith().resolves({
    status: 'mounted',
    fstype: 'exfat',
    mountpoint: UsbPartitionMountpointSchema.decode(tmpDir),
  });
  usbDrive.sync.expectCallWith().resolves();
  const result = await exporter.exportDataToUsbDrive(
    'bucket',
    'test.txt',
    'bar'
  );
  expect(result).toEqual(ok([path]));
  expect(await readFile(path, 'utf-8')).toEqual('bar');
});

test('exportDataToUsbDrive with a size that fits', async () => {
  const tmpDir = makeTemporaryDirectory();
  usbDrive.status.expectCallWith().resolves({
    status: 'mounted',
    fstype: 'fat32',
    maxFileSize: 2 ** 32 - 1,
    mountpoint: UsbPartitionMountpointSchema.decode(tmpDir),
    totalBytes: 2 ** 40,
    availableBytes: 2 ** 40,
  });
  usbDrive.sync.expectCallWith().resolves();
  const result = await exporter.exportDataToUsbDrive(
    'bucket',
    'test.txt',
    'bar',
    { size: 3 }
  );
  expect(result).toEqual(ok([join(tmpDir, 'bucket/test.txt')]));
});

test('exportDataToUsbDrive with a size over the file system limit', async () => {
  const tmpDir = makeTemporaryDirectory();
  usbDrive.status.expectCallWith().resolves({
    status: 'mounted',
    fstype: 'fat32',
    maxFileSize: 2 ** 32 - 1,
    mountpoint: UsbPartitionMountpointSchema.decode(tmpDir),
    totalBytes: 2 ** 40,
    availableBytes: 2 ** 40,
  });
  const result = await exporter.exportDataToUsbDrive(
    'bucket',
    'test.txt',
    'bar',
    { size: 2 ** 32 }
  );
  expect(result).toEqual<ExportDataResult>(
    err({
      type: 'file-too-large',
      message: "File of 4.0 GB exceeds the USB drive's 4.0 GB file size limit",
    })
  );
  expect(existsSync(join(tmpDir, 'bucket'))).toEqual(false);
});

test.each([
  {
    totalBytes: 2 ** 40,
    availableBytes: 2 ** 20,
    message:
      'File of 1.0 MB does not fit in the 1.0 MB available on the USB drive',
  },
  {
    totalBytes: 2 ** 20,
    availableBytes: 2 ** 20,
    message: 'File of 1.0 MB does not fit on the 1.0 MB USB drive',
  },
])(
  'exportDataToUsbDrive with a size over the available space %o',
  async ({ totalBytes, availableBytes, message }) => {
    const tmpDir = makeTemporaryDirectory();
    usbDrive.status.expectCallWith().resolves({
      status: 'mounted',
      fstype: 'exfat',
      mountpoint: UsbPartitionMountpointSchema.decode(tmpDir),
      totalBytes,
      availableBytes,
    });
    const result = await exporter.exportDataToUsbDrive(
      'bucket',
      'test.txt',
      'bar',
      { size: 2 ** 20 }
    );
    expect(result).toEqual<ExportDataResult>(
      err({
        type: 'insufficient-space',
        message,
      })
    );
    expect(existsSync(join(tmpDir, 'bucket'))).toEqual(false);
  }
);
