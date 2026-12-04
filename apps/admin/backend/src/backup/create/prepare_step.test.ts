import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { join, relative } from 'node:path';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { makeTemporaryDirectory } from '@votingworks/fixtures';
import { BaseLogger, LogSource, mockLogger } from '@votingworks/logging';
import { mkdtemp } from 'node:fs/promises';
import { getDiskSpaceSummaries } from '@votingworks/backend';
import { err } from '@votingworks/basics';
import { exchangePaths } from '@votingworks/fs';
import {
  addCvrWithBallotImage,
  addElectionDefinitionBallotFiles,
  GENEROUS_AVAILABLE_KB,
  makeConfiguredWorkspace,
  mockDiskSpace,
  whileWriting,
} from '../../../test/backup.ts';
import { createWorkspace } from '../../util/workspace.ts';
import { Store } from '../../store.ts';
import { BackupStagingArea } from '../staging_area.ts';
import { FileBackedMachineModeController } from '../../machine_mode.ts';
import { prepare } from './prepare_step.ts';

vi.mock(
  import('node:fs/promises'),
  async (importActual): Promise<typeof import('node:fs/promises')> => {
    const actual = await importActual();
    return {
      ...actual,
      mkdtemp: vi.fn(actual.mkdtemp) as unknown as typeof mkdtemp,
    };
  }
);

vi.mock(
  import('@votingworks/fs'),
  async (importActual): Promise<typeof import('@votingworks/fs')> => {
    const actual = await importActual();
    return { ...actual, exchangePaths: vi.fn(actual.exchangePaths) };
  }
);

vi.mock(
  import('@votingworks/backend'),
  async (importActual): Promise<typeof import('@votingworks/backend')> => {
    const actual = await importActual();
    return {
      ...actual,
      getDiskSpaceSummaries: vi.fn(),
    };
  }
);

beforeEach(() => {
  mockDiskSpace();
});

afterEach(() => {
  vi.restoreAllMocks();
});

test('reclaims a killed run’s staging area before measuring free space', async () => {
  const workspace = await makeConfiguredWorkspace();
  addCvrWithBallotImage(workspace);

  // What a run killed mid-copy leaves: a staging area holding a real copy of
  // the database, at the one path a staging area ever occupies.
  const stagingAreaPath = BackupStagingArea.pathIn(workspace.path);
  mkdirSync(join(stagingAreaPath, 'copy-root'), { recursive: true });
  writeFileSync(join(stagingAreaPath, 'copy-root', 'data.db'), 'stale');

  // A killed run's snapshot is a real copy, so it has to be reclaimed before
  // free space is measured or it counts against the space this backup needs.
  let staleBytesAtMeasureTime: number | undefined;
  vi.mocked(getDiskSpaceSummaries).mockImplementation((paths) => {
    staleBytesAtMeasureTime ??= existsSync(
      join(stagingAreaPath, 'copy-root', 'data.db')
    )
      ? 1
      : 0;
    return Promise.resolve(
      paths.map((path) => ({
        path,
        mountpoint: '/',
        total: GENEROUS_AVAILABLE_KB,
        used: 0,
        available: GENEROUS_AVAILABLE_KB,
      }))
    );
  });

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });
  const { source, snapshotStore: store } = result.unsafeUnwrap();

  expect(staleBytesAtMeasureTime).toEqual(0);

  // The stale copy is gone, replaced by this run's staging area.
  expect(
    readFileSync(join(stagingAreaPath, 'copy-root', 'data.db')).toString()
  ).not.toEqual('stale');

  store.close();
  await source.cleanup();
  expect(existsSync(stagingAreaPath)).toEqual(false);
});

test('refuses while a write transaction is open on the workspace', async () => {
  const workspace = await makeConfiguredWorkspace();

  const result = await whileWriting(workspace, () =>
    prepare({
      workspace,
      target: makeTemporaryDirectory(),
      logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
    })
  );

  expect(result.err()).toEqual({
    type: 'write-in-progress',
    message:
      'Cannot back up while another operation is writing to the database',
  });
});

test('reports a write that began after the snapshot was cleared to start', async () => {
  const workspace = await makeConfiguredWorkspace();

  // A write that slips into the window between the check and the snapshot
  // starting is caught by the snapshot itself, which reports it this way.
  vi.spyOn(workspace.store, 'backupTo').mockResolvedValueOnce(
    err({ type: 'write-in-progress' })
  );

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  expect(result.err()).toEqual({
    type: 'write-in-progress',
    message:
      'Cannot back up while another operation is writing to the database',
  });
});

test('refuses when a backup of the workspace is already running', async () => {
  const workspace = await makeConfiguredWorkspace();
  const held = (
    await BackupStagingArea.inWorkspace(workspace.path)
  ).unsafeUnwrap();

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  expect(result.err()).toEqual({
    type: 'backup-in-progress',
    message: 'Another backup of this workspace is already running',
  });

  await held.cleanup();
});

test('fails when no election is configured', async () => {
  const logger = new BaseLogger(LogSource.VxAdminService);
  const workspace = createWorkspace(makeTemporaryDirectory(), logger);

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  expect(result.err()).toEqual({
    type: 'unconfigured',
    message: 'An unconfigured VxAdmin cannot be backed up',
  });
});

test('fails when the backup target directory does not exist', async () => {
  const workspace = await makeConfiguredWorkspace();
  const target = join(makeTemporaryDirectory(), 'not-mounted');

  const result = await prepare({
    workspace,
    target,
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  expect(result.err()).toEqual({
    type: 'file-not-found',
    path: target,
    message: 'Backup target directory could not be found',
  });
});

test('fails when the backup target is not a directory', async () => {
  const workspace = await makeConfiguredWorkspace();
  const target = join(makeTemporaryDirectory(), 'target-file');
  writeFileSync(target, 'not a directory');

  const result = await prepare({
    workspace,
    target,
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  expect(result.err()).toEqual({
    type: 'not-directory',
    path: target,
    message: `${target} is not a directory`,
  });
});

test('fails when the backup target goes away while staging', async () => {
  const workspace = await makeConfiguredWorkspace();
  const target = makeTemporaryDirectory();
  vi.mocked(getDiskSpaceSummaries).mockImplementation((paths) => {
    if (paths.includes(target)) {
      // How an unplugged drive shows up: `df` exits non-zero, and the error
      // carries that exit code rather than an ENOENT.
      rmSync(target, { recursive: true, force: true });
      const error: NodeJS.ErrnoException = new Error('df exited with code 1');
      error.code = '1';
      return Promise.reject(error);
    }
    return Promise.resolve(
      paths.map((path) => ({
        path,
        mountpoint: '/',
        total: GENEROUS_AVAILABLE_KB,
        used: 0,
        available: GENEROUS_AVAILABLE_KB,
      }))
    );
  });

  const result = await prepare({
    workspace,
    target,
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  expect(result.err()).toEqual({
    type: 'file-not-found',
    path: target,
    message: 'Backup target directory could not be found',
  });
});

test('fails fast when the target disk space check fails for another reason', async () => {
  const workspace = await makeConfiguredWorkspace();
  const target = makeTemporaryDirectory();
  vi.mocked(getDiskSpaceSummaries).mockImplementation((paths) =>
    paths.includes(target)
      ? Promise.reject(new Error('df is broken'))
      : Promise.resolve(
          paths.map((path) => ({
            path,
            mountpoint: '/',
            total: GENEROUS_AVAILABLE_KB,
            used: 0,
            available: GENEROUS_AVAILABLE_KB,
          }))
        )
  );

  await expect(
    prepare({
      workspace,
      target,
      logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
    })
  ).rejects.toThrow('df is broken');
});

test('fails with insufficient-workspace-storage when the workspace volume is too full', async () => {
  const workspace = await makeConfiguredWorkspace();
  mockDiskSpace((path) =>
    path === workspace.path ? 1 : GENEROUS_AVAILABLE_KB
  );

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  expect(result.err()).toMatchObject({
    type: 'insufficient-workspace-storage',
  });
});

test('fails with insufficient-target-storage when the target volume is too full', async () => {
  const workspace = await makeConfiguredWorkspace();
  addCvrWithBallotImage(workspace);
  const target = makeTemporaryDirectory();
  mockDiskSpace((path) => (path === target ? 1 : GENEROUS_AVAILABLE_KB));

  // Installed after the workspace exists so the last store built is the
  // snapshot's.
  const fileStore = vi.spyOn(Store, 'fileStore');

  const result = await prepare({
    workspace,
    target,
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  expect(result.err()).toMatchObject({ type: 'insufficient-target-storage' });

  // The snapshot it staged is deleted on this path, so its connection has to
  // be closed or the space it holds is never reclaimed.
  const snapshotStore = fileStore.mock.results.at(-1)!.value as Store;
  expect(() => snapshotStore.getCurrentElectionId()).toThrow('is closed');
});

test('stages a database snapshot, election package, and ballot images', async () => {
  const workspace = await makeConfiguredWorkspace();
  const { imagePath, imageData } = addCvrWithBallotImage(workspace);
  const progressEvents: Array<{ type: string }> = [];

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
    onProgressEvent: (event) => progressEvents.push(event),
  });

  const { source: stagingArea } = result.unsafeUnwrap();
  const stagedPaths = stagingArea.listStagedFiles().map((file) => file.path);

  expect(stagedPaths.some((p) => p.endsWith('data.db'))).toEqual(true);
  expect(
    stagedPaths.some((p) =>
      p.endsWith(`${workspace.store.getCurrentElectionId()}.zip`)
    )
  ).toEqual(true);
  expect(stagedPaths.some((p) => p.endsWith('-front'))).toEqual(true);

  expect(progressEvents.map((e) => e.type)).toContain('2_db_snapshot');
  expect(progressEvents.map((e) => e.type)).toContain('3_staging_files');

  await stagingArea.cleanup();
  // the original file must be untouched by staging
  expect(readFileSync(imagePath)).toEqual(imageData);
});

test('stages the election definition ballot files that are on disk', async () => {
  const workspace = await makeConfiguredWorkspace();
  const { officialBallotsPath, testBallotsPath } =
    addElectionDefinitionBallotFiles(workspace);
  unlinkSync(testBallotsPath);

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  const { source: stagingArea } = result.unsafeUnwrap();
  const stagedRelativePaths = stagingArea
    .listStagedFiles()
    .map((file) => file.relativePath);
  expect(stagedRelativePaths).toContain(
    relative(workspace.path, officialBallotsPath)
  );
  expect(stagedRelativePaths).not.toContain(
    relative(workspace.path, testBallotsPath)
  );

  await stagingArea.cleanup();
});

test('fails loudly when a referenced ballot image is missing from disk', async () => {
  const workspace = await makeConfiguredWorkspace();
  const { imagePath } = addCvrWithBallotImage(workspace);

  // Simulate a concurrent deletion: the `ballot_images` row (captured by the
  // database snapshot) still exists, but the underlying file is gone.
  unlinkSync(imagePath);

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  expect(result.err()).toMatchObject({
    type: 'file-not-found',
    path: imagePath,
  });
});

test('cancels before doing any work when the signal is already aborted', async () => {
  const workspace = await makeConfiguredWorkspace();

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
    signal: AbortSignal.abort(),
  });

  expect(result.err()).toEqual({
    type: 'canceled',
    message: 'Backup canceled',
  });

  // Nothing was claimed, so a later run has no leftovers to reclaim.
  expect(existsSync(BackupStagingArea.pathIn(workspace.path))).toEqual(false);
});

test('cancels before snapshotting the database', async () => {
  const workspace = await makeConfiguredWorkspace();
  const controller = new AbortController();

  // Measuring free space is the last thing that happens before the snapshot,
  // which is the expensive part a cancel is meant to avoid paying for.
  vi.mocked(getDiskSpaceSummaries).mockImplementation((paths) => {
    controller.abort();
    return Promise.resolve(
      paths.map((path) => ({
        path,
        mountpoint: '/',
        total: GENEROUS_AVAILABLE_KB,
        used: 0,
        available: GENEROUS_AVAILABLE_KB,
      }))
    );
  });

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
    signal: controller.signal,
  });

  expect(result.err()).toEqual({
    type: 'canceled',
    message: 'Backup canceled',
  });
});

test('cancels partway through snapshotting the database', async () => {
  const workspace = await makeConfiguredWorkspace();
  addCvrWithBallotImage(workspace);
  const controller = new AbortController();

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
    signal: controller.signal,
    onProgressEvent: (event) => {
      if (event.type === '2_db_snapshot') {
        controller.abort();
      }
    },
  });

  expect(result.err()).toEqual({
    type: 'canceled',
    message: 'Backup canceled',
  });

  // The snapshot the aborted backup was writing is not left behind.
  expect(existsSync(BackupStagingArea.pathIn(workspace.path))).toEqual(false);
});

test('cancels after staging files, before measuring the target', async () => {
  const workspace = await makeConfiguredWorkspace();
  addCvrWithBallotImage(workspace);
  const controller = new AbortController();

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
    signal: controller.signal,
    onProgressEvent: (event) => {
      if (event.type === '3_staging_files') {
        controller.abort();
      }
    },
  });

  expect(result.err()).toEqual({
    type: 'canceled',
    message: 'Backup canceled',
  });

  expect(existsSync(BackupStagingArea.pathIn(workspace.path))).toEqual(false);
});

test('refuses to back up a workspace belonging to a client machine', async () => {
  const workspace = await makeConfiguredWorkspace();
  FileBackedMachineModeController.forWorkspace(workspace.path).set('client');

  const result = await prepare({
    workspace,
    target: makeTemporaryDirectory(),
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  // A client machine keeps whatever database it had before it was switched, so
  // backing one up would capture data the machine is no longer using.
  expect(result.err()).toEqual({
    type: 'not-host-mode',
    message:
      'Only a VxAdmin in host mode can be backed up or restored, but this one is in client mode',
  });
  expect(existsSync(BackupStagingArea.pathIn(workspace.path))).toEqual(false);
});

test('refuses a target whose filesystem cannot swap a backup into place', async () => {
  const workspace = await makeConfiguredWorkspace();
  const target = makeTemporaryDirectory();

  // What FAT32 does: `renameat2(2)` with `RENAME_EXCHANGE` is refused, which
  // only the *second* backup to a drive would otherwise discover.
  vi.mocked(exchangePaths).mockReturnValueOnce(
    err({ code: 'EINVAL', message: 'EINVAL: invalid argument, renameexchange' })
  );

  const result = await prepare({
    workspace,
    target,
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  expect(result.err()).toEqual({
    type: 'target-cannot-swap',
    path: target,
    message: expect.stringContaining('cannot hold backups'),
  });

  // Refused before the database was snapshotted, which is the point.
  expect(existsSync(BackupStagingArea.pathIn(workspace.path))).toEqual(false);
});

test('refuses a target that cannot be written to at all', async () => {
  const workspace = await makeConfiguredWorkspace();
  const target = makeTemporaryDirectory();

  // A read-only drive, or one removed between being checked and being written
  // to: the directories the check would exchange cannot even be created. The
  // failure has to be mocked because permissions cannot produce it — CI runs
  // as root, for whom a directory with no write bit is still writable.
  vi.mocked(mkdtemp).mockRejectedValueOnce(
    Object.assign(new Error('EROFS: read-only file system, mkdtemp'), {
      code: 'EROFS',
    })
  );

  const result = await prepare({
    workspace,
    target,
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });

  expect(result.err()).toMatchObject({ type: 'target-cannot-swap' });
});

test('leaves nothing behind after checking that the target can swap', async () => {
  const workspace = await makeConfiguredWorkspace();
  const target = makeTemporaryDirectory();

  const result = await prepare({
    workspace,
    target,
    logger: mockLogger({ fn: vi.fn, role: 'system_administrator' }),
  });
  const { source, snapshotStore } = result.unsafeUnwrap();

  // The directories the check exchanged are gone, so a drive that has never
  // been backed up to still looks that way.
  expect(readdirSync(target)).toEqual([]);

  snapshotStore.close();
  await source.cleanup();
});
