import { dirname, join, relative } from 'node:path';
import * as ts from 'typescript';
import { statSync } from 'node:fs';
import type { PnpmPackageInfo } from '@votingworks/monorepo-utils';

export interface Tsconfig {
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly compilerOptions?: ts.CompilerOptions;
  readonly references?: readonly ts.ProjectReference[];
}

export interface MissingConfigFileIssue {
  readonly kind: 'MissingConfigFile';
  readonly tsconfigPath: string;
}

export interface InvalidPropertyValueIssue {
  readonly kind: 'InvalidPropertyValue';
  readonly tsconfigPath: string;
  readonly propertyKeyPath: string;
  readonly actualValue: unknown;
  readonly expectedValue: unknown;
}

export interface UnexpectedConfigFileIssue {
  readonly kind: 'UnexpectedConfigFile';
  readonly tsconfigPath: string;
}

export interface MissingWorkspaceDependencyIssue {
  readonly kind: 'MissingWorkspaceDependency';
  readonly packageJsonPath: string;
  readonly dependencyName: string;
}

export interface RootIncludeMismatchIssue {
  readonly kind: 'RootIncludeMismatch';
  readonly tsconfigPath: string;
  readonly missing: readonly string[];
  readonly unexpected: readonly string[];
}

export type ValidationIssue =
  | RootIncludeMismatchIssue
  | MissingConfigFileIssue
  | InvalidPropertyValueIssue
  | UnexpectedConfigFileIssue
  | MissingWorkspaceDependencyIssue;

export type ValidationIssueKind = ValidationIssue['kind'];

export function maybeReadTsconfig(filepath: string): Tsconfig | undefined {
  if (!statSync(dirname(filepath)).isDirectory()) {
    throw new Error(`directory ${dirname(filepath)} does not exist`);
  }

  if (!ts.sys.fileExists(filepath)) {
    return undefined;
  }

  const { config, error } = ts.readConfigFile(filepath, ts.sys.readFile);
  if (error) {
    throw error;
  }
  return config;
}

export function* checkTsconfig(
  tsconfig: Tsconfig,
  tsconfigPath: string
): Generator<ValidationIssue> {
  const { noEmit, composite } = tsconfig.compilerOptions ?? {};

  // Nothing emits: `tsconfig.shared.json` sets `noEmit: true` and packages
  // export their `src/*.ts` directly, so there are no project references.
  if (noEmit !== undefined) {
    yield {
      kind: 'InvalidPropertyValue',
      tsconfigPath,
      propertyKeyPath: 'compilerOptions.noEmit',
      actualValue: noEmit,
      expectedValue: 'inherited (unset)',
    };
  }

  if (composite !== undefined) {
    yield {
      kind: 'InvalidPropertyValue',
      tsconfigPath,
      propertyKeyPath: 'compilerOptions.composite',
      actualValue: composite,
      expectedValue: 'unset',
    };
  }

  if (tsconfig.references !== undefined) {
    yield {
      kind: 'InvalidPropertyValue',
      tsconfigPath,
      propertyKeyPath: 'references',
      actualValue: JSON.stringify(tsconfig.references),
      expectedValue: 'unset',
    };
  }

  if (!Array.isArray(tsconfig.include)) {
    yield {
      kind: 'InvalidPropertyValue',
      tsconfigPath,
      propertyKeyPath: `include`,
      actualValue: tsconfig.include,
      expectedValue: 'an array of paths',
    };
  }

  if (tsconfig.exclude && !Array.isArray(tsconfig.exclude)) {
    yield {
      kind: 'InvalidPropertyValue',
      tsconfigPath,
      propertyKeyPath: `exclude`,
      actualValue: tsconfig.exclude,
      expectedValue: 'an array of paths',
    };
  }
}

export async function* checkConfig(
  workspacePackages: ReadonlyMap<string, PnpmPackageInfo>
): AsyncGenerator<ValidationIssue> {
  for (const pkg of workspacePackages.values()) {
    const { packageJson, packageJsonPath } = pkg;

    if (!packageJson || !packageJsonPath) {
      continue;
    }

    // The monorepo migrated to a root-level `@typescript/native` compiler, so
    // individual packages no longer declare a `typescript` devDependency. Gate on
    // the presence of a tsconfig.json instead — a robust signal that a package
    // uses TypeScript, independent of how the compiler is provided.
    if (!ts.sys.fileExists(join(pkg.path, 'tsconfig.json'))) {
      continue;
    }

    const workspaceDependencies = [
      ...(packageJson.dependencies
        ? Object.entries(packageJson.dependencies)
        : []),
      ...(packageJson.devDependencies
        ? Object.entries(packageJson.devDependencies)
        : []),
    ].flatMap(([name, version]) =>
      name !== packageJson.name && version.startsWith('workspace:')
        ? [name]
        : []
    );

    let hasMissingWorkspaceDependency = false;
    for (const workspaceDependency of workspaceDependencies) {
      if (!workspacePackages.has(workspaceDependency)) {
        hasMissingWorkspaceDependency = true;
        yield {
          kind: 'MissingWorkspaceDependency',
          packageJsonPath,
          dependencyName: workspaceDependency,
        };
      }
    }

    if (hasMissingWorkspaceDependency) {
      continue;
    }

    const tsconfigPath = join(pkg.path, 'tsconfig.json');
    const tsconfig = maybeReadTsconfig(tsconfigPath);

    if (!tsconfig) {
      yield {
        kind: 'MissingConfigFile',
        tsconfigPath,
      };
      continue;
    }

    yield* checkTsconfig(tsconfig, tsconfigPath);

    const tsconfigBuildPath = join(pkg.path, 'tsconfig.build.json');
    if (ts.sys.fileExists(tsconfigBuildPath)) {
      yield { kind: 'UnexpectedConfigFile', tsconfigPath: tsconfigBuildPath };
    }
  }
}

/** Checks that the root tsconfig.json includes exactly the packages' `include` paths. */
export function* checkRootConfig(
  root: string,
  workspacePackages: ReadonlyMap<string, PnpmPackageInfo>
): Generator<ValidationIssue> {
  const tsconfigPath = join(root, 'tsconfig.json');
  const actual = new Set(maybeReadTsconfig(tsconfigPath)?.include ?? []);
  const expected = new Set<string>();

  for (const pkg of workspacePackages.values()) {
    const include = maybeReadTsconfig(join(pkg.path, 'tsconfig.json'))?.include;
    for (const path of include ?? []) {
      expected.add(relative(root, join(pkg.path, path)));
    }
  }

  const missing = [...expected].filter((path) => !actual.has(path)).sort();
  const unexpected = [...actual].filter((path) => !expected.has(path)).sort();
  if (missing.length > 0 || unexpected.length > 0) {
    yield { kind: 'RootIncludeMismatch', tsconfigPath, missing, unexpected };
  }
}
