import { assert, lines } from '@votingworks/basics';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import type { PnpmPackageInfo, PackageJson } from './types.ts';

function getAbsoluteRootPath(root: string): string {
  return isAbsolute(root) ? root : join(process.cwd(), root);
}

/**
 * Read a JSON file, returning `undefined` if the file does not exist.
 */
function maybeReadJson(filepath: string): unknown {
  try {
    return JSON.parse(readFileSync(filepath, { encoding: 'utf-8' }));
  } catch {
    // @coverage-exclude
    return undefined;
  }
}

/**
 * Read a `package.json` file, returning `undefined` if the file does not exist.
 */
function maybeReadPackageJson(filepath: string): PackageJson | undefined {
  return maybeReadJson(filepath) as PackageJson | undefined;
}

/**
 * Get all pnpm workspace package paths.
 */
export function getWorkspacePackagePaths(root: string): string[] {
  const absoluteRootPath = getAbsoluteRootPath(root);
  const stdout = execFileSync(
    'pnpm',
    ['recursive', 'list', '--depth=-1', '--parseable'],
    { cwd: absoluteRootPath, encoding: 'utf-8' }
  );
  return lines(stdout)
    .map((line) => relative(absoluteRootPath, line))
    .filter((line) => line.length > 0)
    .toArray()
    .sort();
}

/**
 * Get all pnpm workspace package info by package name.
 */
export function getWorkspacePackageInfo(
  root: string
): Map<string, PnpmPackageInfo> {
  const result = new Map<string, PnpmPackageInfo>();

  for (const path of getWorkspacePackagePaths(root)) {
    const packageJsonPath = join(root, path, 'package.json');
    const packageJson = maybeReadPackageJson(packageJsonPath);
    assert(packageJson);

    result.set(packageJson.name, {
      path: join(root, path),
      relativePath: path,
      name: packageJson.name,
      version: packageJson.version,
      main: packageJson.main,
      module: packageJson.module,
      source:
        // ESM packages declare their entry point via `exports` rather than
        // `main`/`module`, so check all three.
        (packageJson.main || packageJson.module || packageJson.exports) &&
        existsSync(join(root, path, 'src/index.ts'))
          ? 'src/index.ts'
          : undefined,
      packageJson,
      packageJsonPath,
    });
  }

  return result;
}
