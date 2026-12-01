import { afterEach, beforeEach, expect, test } from 'vitest';
import { Buffer } from 'node:buffer';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { err, ok } from '@votingworks/basics';
import { electionGridLayoutNewHampshireTestBallotFixtures } from '@votingworks/fixtures';
import { makeTemporaryDirectory } from '@votingworks/fixtures/tmpdir';
import {
  type MockUsbDrive,
  createMockUsbDrive,
} from '@votingworks/usb-drive/mocks';
import {
  type UsbDriveFileSelector,
  listUsbDriveDirectory,
  resolveUsbDrivePath,
  searchUsbDrive,
} from './usb_drive_files.js';
import { createUsbDriveFilesApi } from './api.js';

const { castVoteRecordExport } =
  electionGridLayoutNewHampshireTestBallotFixtures;

const JSON_SELECTOR: UsbDriveFileSelector = {
  type: 'file',
  extensions: ['json'],
};
const CVR_SELECTOR: UsbDriveFileSelector = { type: 'cast-vote-record-export' };

let mockUsbDrive: MockUsbDrive;

beforeEach(() => {
  mockUsbDrive = createMockUsbDrive();
});

afterEach(() => {
  mockUsbDrive.assertComplete();
});

async function getMountpoint(): Promise<string> {
  const status = await mockUsbDrive.usbDrive.status();
  if (status.status !== 'mounted') throw new Error('not mounted');
  return status.mountpoint;
}

test('resolveUsbDrivePath', async () => {
  mockUsbDrive.removeUsbDrive();
  expect(await resolveUsbDrivePath(mockUsbDrive.usbDrive, 'a')).toEqual(
    err('no-usb-drive')
  );

  mockUsbDrive.insertUsbDrive({ dir: { 'a.json': Buffer.from('{}') } });
  const mountpoint = await getMountpoint();
  const outside = makeTemporaryDirectory();
  symlinkSync(outside, join(mountpoint, 'escape'));

  expect(
    await resolveUsbDrivePath(mockUsbDrive.usbDrive, 'dir/a.json')
  ).toEqual(ok(join(mountpoint, 'dir/a.json')));
  expect(await resolveUsbDrivePath(mockUsbDrive.usbDrive, '')).toEqual(
    ok(mountpoint)
  );
  expect(await resolveUsbDrivePath(mockUsbDrive.usbDrive, '/etc')).toEqual(
    err('invalid-path')
  );
  expect(await resolveUsbDrivePath(mockUsbDrive.usbDrive, '..')).toEqual(
    err('invalid-path')
  );
  expect(await resolveUsbDrivePath(mockUsbDrive.usbDrive, 'escape')).toEqual(
    err('invalid-path')
  );
  expect(await resolveUsbDrivePath(mockUsbDrive.usbDrive, 'missing')).toEqual(
    err('not-found')
  );
});

test('listUsbDriveDirectory with a file selector', async () => {
  mockUsbDrive.insertUsbDrive({
    'a.json': Buffer.from('{}'),
    'B.JSON': Buffer.from('{}'),
    'c.txt': Buffer.from(''),
    '.hidden.json': Buffer.from('{}'),
    sub: {},
  });

  const result = await listUsbDriveDirectory(
    mockUsbDrive.usbDrive,
    '',
    JSON_SELECTOR
  );
  expect(result.unsafeUnwrap()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: 'file',
        relativePath: 'a.json',
        size: 2,
      }),
      expect.objectContaining({ type: 'file', relativePath: 'B.JSON' }),
      { type: 'directory', name: 'sub', relativePath: 'sub' },
    ])
  );
  expect(result.unsafeUnwrap()).toHaveLength(3);

  expect(
    await listUsbDriveDirectory(mockUsbDrive.usbDrive, 'a.json', JSON_SELECTOR)
  ).toEqual(err('not-directory'));
  expect(
    await listUsbDriveDirectory(mockUsbDrive.usbDrive, '..', JSON_SELECTOR)
  ).toEqual(err('invalid-path'));
});

test('listUsbDriveDirectory with a CVR export selector', async () => {
  mockUsbDrive.insertUsbDrive({
    'renamed-export': castVoteRecordExport.asDirectoryPath(),
    'not-an-export': {},
    'metadata.json': Buffer.from('{}'),
  });

  const result = await listUsbDriveDirectory(
    mockUsbDrive.usbDrive,
    '',
    CVR_SELECTOR
  );
  expect(result.unsafeUnwrap()).toEqual(
    expect.arrayContaining([
      {
        type: 'cast-vote-record-export',
        name: 'renamed-export',
        relativePath: 'renamed-export',
        cvrCount: 184,
        exportTimestamp: expect.any(Date),
        isTestMode: true,
        scannerIds: expect.any(Array),
      },
      {
        type: 'directory',
        name: 'not-an-export',
        relativePath: 'not-an-export',
      },
    ])
  );
  expect(result.unsafeUnwrap()).toHaveLength(2);
});

test('searchUsbDrive finds nested CVR exports without descending into them', async () => {
  mockUsbDrive.insertUsbDrive({
    election: {
      'cast-vote-records': {
        'machine_0000__2024-01-01_00-00-00':
          castVoteRecordExport.asDirectoryPath(),
      },
    },
    elsewhere: castVoteRecordExport.asDirectoryPath(),
  });

  const result = (
    await searchUsbDrive(mockUsbDrive.usbDrive, CVR_SELECTOR)
  ).unsafeUnwrap();
  expect(result.truncated).toEqual(false);
  expect(result.entries.map((e) => e.relativePath).sort()).toEqual([
    'election/cast-vote-records/machine_0000__2024-01-01_00-00-00',
    'elsewhere',
  ]);
});

test('searchUsbDrive respects maxDepth and skips unreadable directories', async () => {
  mockUsbDrive.insertUsbDrive({
    'top.json': Buffer.from('{}'),
    a: { b: { 'deep.json': Buffer.from('{}') } },
  });
  const lockedPath = join(await getMountpoint(), 'locked');
  mkdirSync(lockedPath, { mode: 0o000 });

  const result = (
    await searchUsbDrive(mockUsbDrive.usbDrive, JSON_SELECTOR, { maxDepth: 2 })
  ).unsafeUnwrap();
  chmodSync(lockedPath, 0o755);
  expect(result.entries.map((e) => e.relativePath)).toEqual(['top.json']);
});

test('searchUsbDrive truncates large result sets', async () => {
  mockUsbDrive.insertUsbDrive({});
  const mountpoint = await getMountpoint();
  for (let i = 0; i < 201; i += 1) {
    writeFileSync(join(mountpoint, `${i}.json`), '{}');
  }

  const result = (
    await searchUsbDrive(mockUsbDrive.usbDrive, JSON_SELECTOR)
  ).unsafeUnwrap();
  expect(result.truncated).toEqual(true);
  expect(result.entries).toHaveLength(200);
});

test('searchUsbDrive with no USB drive', async () => {
  mockUsbDrive.removeUsbDrive();
  expect(await searchUsbDrive(mockUsbDrive.usbDrive, JSON_SELECTOR)).toEqual(
    err('no-usb-drive')
  );
});

test('createUsbDriveFilesApi', async () => {
  mockUsbDrive.insertUsbDrive({ 'a.json': Buffer.from('{}') });
  const api = createUsbDriveFilesApi({ usbDrive: mockUsbDrive.usbDrive });

  expect(
    (
      await api.listUsbDriveDirectory({
        relativePath: '',
        selector: JSON_SELECTOR,
      })
    ).unsafeUnwrap()
  ).toHaveLength(1);
  expect(
    (await api.searchUsbDrive({ selector: JSON_SELECTOR })).unsafeUnwrap()
      .entries
  ).toHaveLength(1);
});
