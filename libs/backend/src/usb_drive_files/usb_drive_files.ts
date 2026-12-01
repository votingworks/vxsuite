import { promises as fs } from 'node:fs';
import { extname, isAbsolute, join, relative, sep } from 'node:path';
import {
  type Result,
  err,
  iter,
  ok,
  throwIllegalValue,
} from '@votingworks/basics';
import {
  type FileSystemEntry,
  FileSystemEntryType,
  listDirectory,
} from '@votingworks/fs';
import type { UsbDrive } from '@votingworks/usb-drive';
import {
  isTestReport,
  readCastVoteRecordExportMetadata,
} from '../cast_vote_records/import.js';

/** What a USB drive file picker lets the user select. */
export type UsbDriveFileSelector =
  | { readonly type: 'file'; readonly extensions: readonly string[] }
  | { readonly type: 'cast-vote-record-export' };

/** An entry shown in a USB drive file picker. */
export type UsbDriveEntry =
  | {
      readonly type: 'directory';
      readonly name: string;
      readonly relativePath: string;
    }
  | {
      readonly type: 'file';
      readonly name: string;
      readonly relativePath: string;
      readonly size: number;
      readonly mtime: Date;
    }
  | {
      readonly type: 'cast-vote-record-export';
      readonly name: string;
      readonly relativePath: string;
      readonly cvrCount: number;
      readonly exportTimestamp: Date;
      readonly isTestMode: boolean;
      readonly scannerIds: readonly string[];
    };

/** Errors resolving or listing a path on the USB drive. */
export type UsbDrivePathError =
  | 'no-usb-drive'
  | 'invalid-path'
  | 'not-found'
  | 'not-directory'
  | 'permission-denied';

/** Result of searching a USB drive for selectable entries. */
export interface UsbDriveSearchResult {
  readonly entries: readonly UsbDriveEntry[];
  readonly truncated: boolean;
}

const DEFAULT_SEARCH_DEPTH = 4;
const MAX_SEARCH_RESULTS = 200;

interface ResolvedPath {
  readonly root: string;
  readonly absolutePath: string;
}

async function resolvePath(
  usbDrive: UsbDrive,
  relativePath: string
): Promise<Result<ResolvedPath, UsbDrivePathError>> {
  const status = await usbDrive.status();
  if (status.status !== 'mounted') {
    return err('no-usb-drive');
  }
  if (isAbsolute(relativePath)) {
    return err('invalid-path');
  }

  const root = await fs.realpath(status.mountpoint);
  let absolutePath: string;
  try {
    absolutePath = await fs.realpath(join(root, relativePath));
  } catch {
    return err('not-found');
  }

  if (absolutePath !== root && !absolutePath.startsWith(root + sep)) {
    return err('invalid-path');
  }
  return ok({ root, absolutePath });
}

/**
 * Resolves `relativePath` against the mounted USB drive, rejecting paths that
 * escape it via `..` or symlinks.
 */
export async function resolveUsbDrivePath(
  usbDrive: UsbDrive,
  relativePath: string
): Promise<Result<string, UsbDrivePathError>> {
  const resolved = await resolvePath(usbDrive, relativePath);
  return resolved.isOk() ? ok(resolved.ok().absolutePath) : resolved;
}

async function toUsbDriveEntry(
  root: string,
  entry: FileSystemEntry,
  selector: UsbDriveFileSelector
): Promise<UsbDriveEntry | undefined> {
  const relativePath = relative(root, entry.path);

  if (entry.type === FileSystemEntryType.Directory) {
    if (selector.type === 'cast-vote-record-export') {
      const metadataResult = await readCastVoteRecordExportMetadata(entry.path);
      if (metadataResult.isOk()) {
        const metadata = metadataResult.ok();
        return {
          type: 'cast-vote-record-export',
          name: entry.name,
          relativePath,
          cvrCount: iter(metadata.batchManifest)
            .map((batch) => batch.sheetCount)
            .sum(),
          exportTimestamp: new Date(
            metadata.castVoteRecordReportMetadata.GeneratedDate
          ),
          isTestMode: isTestReport(metadata.castVoteRecordReportMetadata),
          scannerIds: [
            ...new Set(metadata.batchManifest.map((b) => b.scannerId)),
          ],
        };
      }
    }
    return { type: 'directory', name: entry.name, relativePath };
  }

  if (
    entry.type === FileSystemEntryType.File &&
    selector.type === 'file' &&
    selector.extensions.includes(extname(entry.name).slice(1).toLowerCase())
  ) {
    return {
      type: 'file',
      name: entry.name,
      relativePath,
      size: entry.size,
      mtime: entry.mtime,
    };
  }

  return undefined;
}

async function listEntries(
  root: string,
  absolutePath: string,
  selector: UsbDriveFileSelector
): Promise<Result<UsbDriveEntry[], UsbDrivePathError>> {
  const entries: UsbDriveEntry[] = [];
  for await (const result of listDirectory(absolutePath, {
    excludeHidden: true,
  })) {
    if (result.isErr()) {
      const errorType = result.err().type;
      switch (errorType) {
        // @coverage-exclude: only if the directory is removed mid-listing
        case 'no-entity':
          return err('not-found');
        case 'not-directory':
          return err('not-directory');
        case 'permission-denied':
          return err('permission-denied');
        default:
          throwIllegalValue(errorType);
      }
    }
    const entry = await toUsbDriveEntry(root, result.ok(), selector);
    if (entry) {
      entries.push(entry);
    }
  }
  return ok(entries);
}

/** Lists the directories and selectable entries in a USB drive directory. */
export async function listUsbDriveDirectory(
  usbDrive: UsbDrive,
  relativePath: string,
  selector: UsbDriveFileSelector
): Promise<Result<UsbDriveEntry[], UsbDrivePathError>> {
  const resolved = await resolvePath(usbDrive, relativePath);
  if (resolved.isErr()) {
    return resolved;
  }
  const { root, absolutePath } = resolved.ok();
  const listResult = await listEntries(root, absolutePath, selector);
  return listResult.isOk()
    ? ok(listResult.ok().sort((a, b) => a.name.localeCompare(b.name)))
    : listResult;
}

/**
 * Searches the USB drive breadth-first for selectable entries, without
 * descending into selected directories (e.g. one directory per CVR).
 */
export async function searchUsbDrive(
  usbDrive: UsbDrive,
  selector: UsbDriveFileSelector,
  { maxDepth = DEFAULT_SEARCH_DEPTH }: { maxDepth?: number } = {}
): Promise<Result<UsbDriveSearchResult, UsbDrivePathError>> {
  const resolved = await resolvePath(usbDrive, '');
  if (resolved.isErr()) {
    return resolved;
  }
  const { root } = resolved.ok();

  const found: UsbDriveEntry[] = [];
  let directories = [root];
  for (let depth = 1; depth <= maxDepth && directories.length > 0; depth += 1) {
    const nextDirectories: string[] = [];
    for (const directory of directories) {
      const listResult = await listEntries(root, directory, selector);
      if (listResult.isErr()) {
        continue;
      }
      for (const entry of listResult.ok()) {
        if (entry.type === 'directory') {
          nextDirectories.push(join(root, entry.relativePath));
        } else {
          found.push(entry);
          if (found.length >= MAX_SEARCH_RESULTS) {
            return ok({ entries: found, truncated: true });
          }
        }
      }
    }
    directories = nextDirectories;
  }

  return ok({ entries: found, truncated: false });
}
