import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { findUnusedPackages } from '../unused.ts';
import { getWorkspacePackageInfo } from '../pnpm.ts';

// The repo root is four levels up from `src/bin/`.
const MONOREPO_ROOT = join(import.meta.dirname, '..', '..', '..', '..');

function pruneUnusedPackages({
  dryRun = false,
}: { dryRun?: boolean } = {}): void {
  let count = 0;

  function doPrunePass(): void {
    const initialCount = count;
    const pkgs = getWorkspacePackageInfo(MONOREPO_ROOT);

    for (const pkg of findUnusedPackages(pkgs)) {
      process.stdout.write(`${dryRun ? '[skip] ' : ''}Removing ${pkg.name}…\n`);
      if (!dryRun) {
        rmSync(pkg.path, { recursive: true });
      }
      count += 1;
    }

    if (count > initialCount) {
      doPrunePass();
    }
  }

  doPrunePass();

  process.stdout.write(
    dryRun
      ? `Would remove ${count} packages.\n`
      : `Removed ${count} packages.\n`
  );
}

pruneUnusedPackages({ dryRun: process.argv.includes('--dry-run') });
