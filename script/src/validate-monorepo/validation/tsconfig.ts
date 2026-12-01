import { basename, dirname, join, relative } from 'node:path';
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

export interface MissingReferenceIssue {
  readonly kind: 'MissingReference';
  readonly tsconfigPath: string;
  readonly referencingPath: string;
  readonly expectedReferencePath: string;
}

export interface UnexpectedReferenceIssue {
  readonly kind: 'UnexpectedReference';
  readonly tsconfigPath: string;
  readonly packageJsonPath: string;
  readonly referencePath: string;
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
  | MissingReferenceIssue
  | UnexpectedReferenceIssue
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
  const isBuild = basename(tsconfigPath) === 'tsconfig.build.json';
  const {
    noEmit,
    rootDir,
    outDir,
    declaration,
    declarationMap,
    tsBuildInfoFile,
    ...otherCompilerOptions
  } = tsconfig.compilerOptions ?? {};

  // `tsconfig.shared.json` sets `noEmit: true`; only build configs may re-enable
  // emit, and they must do so explicitly.
  if (isBuild ? noEmit !== false : noEmit !== undefined) {
    yield {
      kind: 'InvalidPropertyValue',
      tsconfigPath,
      propertyKeyPath: 'compilerOptions.noEmit',
      actualValue: noEmit,
      expectedValue: isBuild ? false : 'inherited (unset)',
    };
  }

  if (isBuild) {
    if (!rootDir) {
      yield {
        kind: 'InvalidPropertyValue',
        tsconfigPath,
        propertyKeyPath: 'compilerOptions.rootDir',
        actualValue: rootDir,
        expectedValue: 'e.g. "src"',
      };
    }

    if (!outDir) {
      yield {
        kind: 'InvalidPropertyValue',
        tsconfigPath,
        propertyKeyPath: 'compilerOptions.outDir',
        actualValue: rootDir,
        expectedValue: 'e.g. "build"',
      };
    }

    if (declaration !== true) {
      yield {
        kind: 'InvalidPropertyValue',
        tsconfigPath,
        propertyKeyPath: 'compilerOptions.declaration',
        actualValue: declaration,
        expectedValue: true,
      };
    }

    if (!(declarationMap === true || declarationMap === undefined)) {
      yield {
        kind: 'InvalidPropertyValue',
        tsconfigPath,
        propertyKeyPath: 'compilerOptions.declarationMap',
        actualValue: declarationMap,
        expectedValue: 'true or undefined',
      };
    }

    // `composite` forces a build-info file; keeping it in `build/` means
    // `build:self`'s `rm -rf build` discards it, so builds never trust it.
    if (tsBuildInfoFile !== 'build/tsconfig.build.tsbuildinfo') {
      yield {
        kind: 'InvalidPropertyValue',
        tsconfigPath,
        propertyKeyPath: 'compilerOptions.tsBuildInfoFile',
        actualValue: tsBuildInfoFile,
        expectedValue: 'build/tsconfig.build.tsbuildinfo',
      };
    }

    for (const [key, value] of Object.entries(otherCompilerOptions)) {
      yield {
        kind: 'InvalidPropertyValue',
        tsconfigPath,
        propertyKeyPath: `compilerOptions.${key}`,
        actualValue: value,
        expectedValue: 'none',
      };
    }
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

export async function* checkTsconfigMatchesPackageJson(
  tsconfig: Tsconfig,
  tsconfigPath: string,
  workspaceDependencyPackages: readonly PnpmPackageInfo[],
  packageJsonPath: string
): AsyncGenerator<ValidationIssue> {
  const tsconfigReferencesPaths = new Set(
    tsconfig.references?.map(({ path }) => join(tsconfigPath, '..', path)) ?? []
  );

  const expectedReferencePaths = new Set<string>();

  for (const workspaceDependencyPackage of workspaceDependencyPackages) {
    if (workspaceDependencyPackage.name.startsWith('@types/')) {
      continue;
    }

    const expectedWorkspaceDependencyTsconfigBuildPath = join(
      workspaceDependencyPackage.path,
      'tsconfig.build.json'
    );
    expectedReferencePaths.add(expectedWorkspaceDependencyTsconfigBuildPath);

    if (
      maybeReadTsconfig(expectedWorkspaceDependencyTsconfigBuildPath) &&
      !tsconfigReferencesPaths.has(expectedWorkspaceDependencyTsconfigBuildPath)
    ) {
      yield {
        kind: 'MissingReference',
        tsconfigPath,
        referencingPath: packageJsonPath,
        expectedReferencePath: expectedWorkspaceDependencyTsconfigBuildPath,
      };
    }
  }

  for (const referencePath of tsconfigReferencesPaths) {
    if (!expectedReferencePaths.has(referencePath)) {
      yield {
        kind: 'UnexpectedReference',
        tsconfigPath,
        packageJsonPath,
        referencePath,
      };
    }
  }
}

export function* checkTsconfigReferencesMatch(
  tsconfig: Tsconfig,
  tsconfigPath: string,
  otherTsconfig: Tsconfig,
  otherTsconfigPath: string
): Generator<ValidationIssue> {
  const tsconfigReferencesPaths = new Set(
    tsconfig.references?.map(({ path }) => join(tsconfigPath, '..', path)) ?? []
  );
  const otherTsconfigReferencesPaths = new Set(
    otherTsconfig.references?.map(({ path }) =>
      join(otherTsconfigPath, '..', path)
    ) ?? []
  );

  for (const tsconfigReferencePath of tsconfigReferencesPaths) {
    if (!otherTsconfigReferencesPaths.has(tsconfigReferencePath)) {
      yield {
        kind: 'MissingReference',
        tsconfigPath: otherTsconfigPath,
        referencingPath: tsconfigPath,
        expectedReferencePath: tsconfigReferencePath,
      };
    }
  }

  for (const otherTsconfigReferencePath of otherTsconfigReferencesPaths) {
    if (!tsconfigReferencesPaths.has(otherTsconfigReferencePath)) {
      yield {
        kind: 'MissingReference',
        tsconfigPath,
        referencingPath: otherTsconfigPath,
        expectedReferencePath: otherTsconfigReferencePath,
      };
    }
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

    const workspaceDependencyPackages = workspaceDependencies.map((name) =>
      workspacePackages.get(name)
    ) as PnpmPackageInfo[];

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

    yield* checkTsconfigMatchesPackageJson(
      tsconfig,
      tsconfigPath,
      workspaceDependencyPackages,
      packageJsonPath
    );

    const tsconfigBuildPath = join(pkg.path, 'tsconfig.build.json');
    const tsconfigBuild = maybeReadTsconfig(tsconfigBuildPath);

    if (tsconfigBuild) {
      yield* checkTsconfig(tsconfigBuild, tsconfigBuildPath);

      yield* checkTsconfigMatchesPackageJson(
        tsconfigBuild,
        tsconfigBuildPath,
        workspaceDependencyPackages,
        packageJsonPath
      );

      yield* checkTsconfigReferencesMatch(
        tsconfig,
        tsconfigPath,
        tsconfigBuild,
        tsconfigBuildPath
      );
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
