import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  createLifetimeSheetCounter,
  getDiskSpaceSummaries,
  type LifetimeSheetCounter,
} from '@votingworks/backend';
import type { DiskSpaceSummary } from '@votingworks/utils';
import type { Id } from '@votingworks/types';
import type { BaseLogger } from '@votingworks/logging';
import { Store } from '../store.ts';
import type { DiscardedBatchesSummary } from '../types.ts';

export interface Workspace extends Disposable {
  /**
   * The path to the workspace root.
   */
  readonly path: string;

  /**
   * The directory where interpreted images are stored.
   */
  readonly ballotImagesPath: string;

  /**
   * Given a batch ID, returns the directory where the batch's images are stored.
   */
  batchImagesPath(batchId: Id): string;

  /**
   * The directory where files are uploaded.
   */
  readonly uploadsPath: string;

  /**
   * The store associated with the workspace.
   */
  readonly store: Store;

  /**
   * The database holding the imported election package.
   */
  readonly electionPackageDbPath: string;

  /**
   * The persistent count of sheets accepted by this machine.
   */
  readonly lifetimeSheetCounter: LifetimeSheetCounter;

  /**
   * Zero out the data in the workspace, but leave the configuration.
   */
  resetElectionSession(): void;

  /**
   * Unconfigures the machine: removes the election package, every session
   * record (ballots, polls, diagnostics) and every image. The same as deleting
   * the workspace and recreating it.
   */
  unconfigure(): void;

  /**
   * Clears the uploads directory.
   */
  clearUploads(): void;

  /**
   * Clears incomplete batches from the database as well as their ballot image directories.
   */
  cleanupIncompleteBatches(): DiscardedBatchesSummary;

  /** Returns the batches discarded at startup until the operator dismisses the notice. */
  getDiscardedBatches(): DiscardedBatchesSummary | undefined;

  /** Clears the record of batches discarded at startup. */
  clearDiscardedBatches(): void;

  /**
   * Get the disk space summary for the workspace.
   */
  getDiskSpaceSummary: () => Promise<DiskSpaceSummary>;
}

const BATCH_IMAGES_DIRECTORY_PREFIX = 'batch-';

export function createWorkspace(root: string, logger: BaseLogger): Workspace {
  const resolvedRoot = resolve(root);
  const ballotImagesPath = join(resolvedRoot, 'ballot-images');
  const uploadsPath = join(resolvedRoot, 'uploads');
  mkdirSync(ballotImagesPath, { recursive: true });

  const sessionDbPath = join(resolvedRoot, 'session.db');
  const electionPackageDbPath = join(resolvedRoot, 'election-package.db');
  const store = Store.fileStore(sessionDbPath, electionPackageDbPath, logger);

  function batchImagesPath(batchId: Id): string {
    return join(ballotImagesPath, `${BATCH_IMAGES_DIRECTORY_PREFIX}${batchId}`);
  }

  const lifetimeSheetCounter = createLifetimeSheetCounter({
    devRoot: resolvedRoot,
    logger,
  });

  let discardedBatches: DiscardedBatchesSummary | undefined;

  return {
    path: resolvedRoot,
    ballotImagesPath,
    batchImagesPath,
    uploadsPath,
    store,
    electionPackageDbPath,
    lifetimeSheetCounter,
    resetElectionSession() {
      store.resetElectionSession();
      discardedBatches = undefined;
      rmSync(ballotImagesPath, { recursive: true, force: true });
      mkdirSync(ballotImagesPath, { recursive: true });
    },
    unconfigure() {
      store.reset();
      rmSync(ballotImagesPath, { recursive: true, force: true });
      mkdirSync(ballotImagesPath, { recursive: true });
    },
    clearUploads() {
      rmSync(uploadsPath, { recursive: true, force: true });
      mkdirSync(uploadsPath, { recursive: true });
    },
    cleanupIncompleteBatches() {
      const summary = store.cleanupIncompleteBatches();
      if (summary.sheetCount > 0) {
        discardedBatches = summary;
      }
      const batchImagesPaths = new Set(
        store.getAllBatchIds().map(batchImagesPath)
      );
      for (const entry of readdirSync(ballotImagesPath)) {
        const entryPath = join(ballotImagesPath, entry);
        if (
          entry.startsWith(BATCH_IMAGES_DIRECTORY_PREFIX) &&
          !batchImagesPaths.has(entryPath)
        ) {
          rmSync(entryPath, { recursive: true, force: true });
        }
      }
      return summary;
    },
    getDiscardedBatches() {
      return discardedBatches;
    },
    clearDiscardedBatches() {
      discardedBatches = undefined;
    },
    getDiskSpaceSummary: async () => {
      const [summary] = await getDiskSpaceSummaries([resolvedRoot]);
      return summary;
    },
    [Symbol.dispose]: () => {
      store.close();
    },
  };
}
