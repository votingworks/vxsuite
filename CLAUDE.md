# CLAUDE.md - VxSuite Monorepo

## Overview

VxSuite is a paper-ballot voting system built as a TypeScript/React monorepo. It
contains 8 applications and 30+ shared libraries managed with pnpm workspaces.

## Repo Structure

```
apps/           # 8 voting system applications
  admin/        # Election administration
  central-scan/ # Central ballot scanning
  hub/          # Election design (VxHub) — see note below
  mark/         # Ballot marking device
  mark-scan/    # Combined mark + scan device
  pollbook/     # Electronic pollbook
  print/        # Ballot printing
  scan/         # Precinct ballot scanning
libs/           # 30+ shared libraries
  basics/       # Core utility functions and types
  types/        # Shared domain type definitions
  utils/        # General utilities
  ui/           # Shared React UI components (styled-components)
  auth/         # Machine authentication
  backend/      # Node.js data manipulation utilities
  db/           # Database utilities (better-sqlite3)
  grout/        # Type-safe RPC library
  test-utils/   # Shared test utilities
  fixtures/     # Shared test fixtures
  hmpb/         # Hand-marked paper ballot processing
  ballot-interpreter/ # Ballot image interpreter (includes Rust)
  logging/      # Logging utilities
  printing/     # Printer management
  ...
```

Each app typically has `frontend/`, `backend/`, and optionally
`integration-testing/` or `playwright/` subdirectories.

## Tech Stack

- **Language:** TypeScript 7.0 (strict mode)
- **Frontend:** React 18, styled-components, react-router-dom v5,
  @tanstack/react-query v4
- **Backend:** Express 4, better-sqlite3, zod for validation
- **API Layer:** @votingworks/grout (custom type-safe RPC)
- **Package Manager:** pnpm v12 (workspaces)
- **Type-checking:** tsc (TypeScript 7 native compiler), no emit
- **Build:** Vite (frontends), napi/cargo (Rust addons); backends run their
  `.ts` sources directly under Node
- **Node:** 24.22.3
- **Rust:** Used in performance-critical libs (ballot-interpreter, pdi-scanner,
  logging)

**VxHub exception:** VxHub (`apps/hub/`) is the only publicly-hosted application
in the monorepo. Unlike the other apps which run on air-gapped hardware with
better-sqlite3, VxHub uses PostgreSQL and has different infrastructure patterns
(e.g. database migrations, cloud deployment).

## Commands

### Installing Dependencies

```sh
pnpm install
```

### Building

```sh
# Build everything (from repo root)
pnpm build

# Build a specific package and its dependencies
pnpm --filter @votingworks/<package-name> build

# Build the package only, without (re)building its dependencies
pnpm --filter @votingworks/<package-name> build:self
```

A package's public `build`/`lint`/`test:run`/`test:ci`/`clean` scripts delegate
to the `script/vx-task` orchestrator (via
`pnpm -w vx-task <task> $npm_package_name`), which uses Turbo. The actual
per-package work always lives in the `:self` scripts (e.g. `build:self`).

### Running Tests

**Always use `pnpm test:run` to prevent the terminal from hanging in watch
mode:**

```sh
# Run all tests in a package (from that package's directory)
pnpm test:run

# Run a specific test file
pnpm test:run <file_path>

# Run tests matching a pattern
pnpm test:run -t "test name pattern"
```

Do NOT use `pnpm test` or run vitest directly without `--run` — the watch mode
will hang.

Each package's `test` script watches locally (vitest, preceded by a Turbo build
of its dependencies); `test:run` runs once and is what CI runs. Both build the
package's dependencies first via Turbo — see the `:self` split in the
`## Turborepo` section for how. Coverage is enabled only in CI, keyed on the
`CI` env var in `vitest.config.shared.mts` (`coverage.enabled: isCI`), so
`test:run` is fast locally and enforces coverage in CI. Every coverage run ends
with `coverage-check` (`libs/coverage-check`, registered as an istanbul reporter
in the shared config), which requires each uncovered statement/branch to carry
an inline `// @coverage-exclude: <reason>` or `// @coverage-defer: <reason>`
directive and flags stale directives on covered code; code TypeScript proves
unreachable (a `never`-typed reference, e.g. `default: throwIllegalValue(x)`)
needs no directive. The checker is a TypeScript package that every tested
package lists as a devDependency (like `eslint-plugin-vx`) so it is built with
the package's other dependencies — a new package with tests must add
`"@votingworks/coverage-check": "workspace:*"`. To reproduce CI's coverage +
directive check locally from a package directory:

```sh
pnpm test:run --coverage    # or: CI=true pnpm test:run
```

VxHub keeps a dedicated `test:ci` for its Postgres/migration CI steps. Its
backend tests need a local Postgres; check whether one is already running (e.g.
`pg_isready`) before skipping them.

`main` is kept green, so never assume a failure is pre-existing. Treat it as
caused by the branch or the local environment until you've confirmed otherwise.

Don't pipe test output through `tail` or `grep` without `set -o pipefail`: the
pipeline reports the last command's exit code, which hides failures.

### Linting & Formatting

```sh
# Lint everything (from repo root, cached by Turbo)
pnpm lint

# Check for lint errors (from the package directory)
pnpm lint

# Auto-fix lint errors (from the package directory)
pnpm lint:fix

# Or from the repo root using --filter
pnpm --filter @votingworks/<package-name> lint
pnpm --filter @votingworks/<package-name> lint:fix

# Format everything with oxfmt (from repo root), or check without writing
pnpm format
pnpm format:check
```

Formatting is applied by the lint-staged pre-commit hook and verified in CI by
the `validate-monorepo` job's "Check Formatting" step.

### Type Checking

Use `tsc` for type checking. As of TypeScript 7, `tsc` is the native (Go-based)
compiler, installed via the `@typescript/native` alias (`npm:typescript@7.0.2`):

```sh
# Type-check everything (from repo root) as one program over the root tsconfig.json
pnpm type-check
```

Type-checking happens only through the root program (locally and in CI's
`validate-monorepo` job). There is no per-package type-check: a package's
program would include its dependencies' sources and re-check them all. The
per-package `tsconfig.json` files only scope typed ESLint rules and the editor.

The root `tsconfig.json` includes every package's own `include` paths;
`validate-monorepo` keeps the two in sync. Nothing emits: every workspace
package's `exports` point at its `src/*.ts`, so workspace imports resolve to
source and no type-check needs a build first.

`tsc` builds nothing. `build:self` exists only where something other than `tsc`
produces output: Rust addons/binaries (`napi`/`vx-cargo-build`) and the Vite
frontend bundles. Backends and `bin/` scripts run their `src/` under Node's type
stripping, with `--import @votingworks/tsx-hook` (oxc) wherever the import graph
reaches a `.tsx` file.

TypeScript 7 does not ship the classic JavaScript compiler API. The `typescript`
package is therefore aliased to `@typescript/typescript6`, which provides that
API (as `import * as ts from 'typescript'`) for tooling such as
`typescript-eslint` and the custom `eslint-plugin-vx` rules. Its binary is
`tsc6`; do not use it for building — all compilation and type checking
(including in CI) goes through the TypeScript 7 `tsc` from `@typescript/native`.
Aliasing to a distinctly-named package (rather than a second `typescript`) keeps
`import 'typescript'` unambiguous.

### Before Pushing

From the repo root:

```sh
pnpm type-check
pnpm format:check
./script/validate-monorepo    # a script, not a pnpm command
```

In each package you touched, run `pnpm lint` and `pnpm test:run --coverage`. If
you changed a library's exports or behavior, also run the tests of the packages
that depend on it, including app backends and frontends. Leave the
`integration-testing` packages to CI.

### Development Servers

```sh
# Run an app's dev servers (frontend + backend) from repo root
pnpm --filter @votingworks/<app-frontend> start
# ...or from the app's frontend directory
pnpm start
```

Each app frontend's `start` script delegates to `script/vx-dev`. By default it
runs `turbo watch` over the frontend's Vite dev server (`dev:server`) and its
backend service (`dev`). Because `turbo watch` re-runs a task when the package
**or any of its dependencies** change, editing a shared library rebuilds it and
restarts the backend automatically, including transitive dependency changes.

**Stopping dev servers.** Pressing **Ctrl-C** in the terminal running
`pnpm start` stops everything cleanly. But `kill`ing the `pnpm start` process
(it doesn't forward the signal), a `SIGKILL`/editor "stop" button, or a `pkill`
that hits a wrapper instead of the runner can leave the servers running
detached, holding ports 3000/3001/3002. To force-stop everything and free those
ports, run `pnpm kill-dev` (`script/kill-dev`) — it signals `turbo watch` and
sweeps up any orphaned Vite/backend processes.

## Turborepo

Task orchestration and caching are handled by [Turborepo](https://turborepo.com)
(`turbo.json` at the repo root).

Tasks and their wiring (`turbo.json`):

| Task            | Depends on    | Cached outputs                                     |
| --------------- | ------------- | -------------------------------------------------- |
| `build:self`    | `^build:self` | `build/**`, `*.node`                               |
| `lint:self`     | `^build:self` | (logs only)                                        |
| `test:run:self` | `build:self`  | `reports/**` (junit)                               |
| `test:ci:self`  | `build:self`  | `reports/**`; hub's Postgres/migration CI steps    |
| `clean:self`    | —             | not cached                                         |
| `dev:server`    | `^build:self` | not cached (persistent; frontend Vite dev server)  |
| `dev`           | `build:self`  | not cached (persistent + interruptible; a backend) |

Run any task directly with `turbo run <task> [--filter=<pkg>]`. Root scripts
(`pnpm build`, `pnpm lint`, `pnpm test`, `pnpm clean`) wrap the corresponding
Turbo task across all packages; `pnpm type-check` runs `tsc` on the root
`tsconfig.json`.

**The `:self` split and `vx-task` delegation:** each package's public
`build`/`clean`/`lint`/`test:run`/`test:ci` script is a thin delegation of the
form `pnpm -w vx-task <task> $npm_package_name`; the `:self` task does the
actual work (eslint/vitest/vite/cargo). `vx-task` runs
`turbo run <task>:self --filter=$npm_package_name --` (building
`build:self`/`^build:self` first, so the task never runs against unbuilt deps).
Extra args pass straight through, so `pnpm test:run <file>` and
`pnpm test:run -t "pattern"` still work. A test run with extra args is not
itself cached, though: Turbo folds pass-through args into the hash of every task
in the run (dependency builds included), which would rebuild the whole
dependency graph per distinct argument list, so `vx-task` instead builds the
deps through Turbo and runs the package's `test:run:self`/`test:ci:self`
directly with the args. `validate-monorepo` enforces that any package defining a
`:self` task delegates its public task to `vx-task`. The dev-time watcher
`pnpm test` is not a delegated task (it's persistent and interactive); it
prefixes `pnpm -w vx-task build $npm_package_name` and then execs `vitest`
directly, so deps are built once up front while the watcher keeps its native UI.

**Concurrent runs:** don't run turbo commands concurrently in one checkout. A
`build:self` cache miss starts with `rm -rf build`, so another run's tasks that
load that package's Rust addon or bundle fail with `Cannot find module`. The
same applies to a running `pnpm start` or watch-mode `pnpm test` while a shared
library rebuilds. For parallel work, use separate git worktrees: each has its
own `build/` outputs and they still share the turbo cache.

**Cross-worktree cache:** Turbo automatically shares its local cache across git
worktrees of this repo (stored in the main checkout's `.turbo/cache`, i.e.
`$(git rev-parse --git-common-dir)/../.turbo/cache`; a linked worktree's own
`.turbo/cache` is unused), so artifacts built in one worktree are reused in
another with no configuration. The cache is per-machine (not shared between
developers) and unbounded — see [docs/turborepo.md](docs/turborepo.md) for how
to clear it, force a rebuild, and other troubleshooting.

**CI caching:** each CircleCI job restores Turbo's cache directory
(`.turbo/cache`) via `restore_cache`, and jobs on `main` save it again at the
end. Branch jobs are read-only: CircleCI cache keys are immutable, so a key has
to rotate per revision to stay fresh, and letting every job write on every push
to every branch would pile up an archive per job per push. A branch still
restores `main`'s baseline, which is where nearly all of the reuse is; the only
cost is that a branch rebuilds its own changed packages on each push.

The key is scoped to the job name (~60 jobs sharing one key would keep only
whichever finished first, and per-job archives stay small) and to the config
checksum, which covers the executor image — an image bump can't replay artifacts
built by a different toolchain. CI also exports `VX_TOOLCHAIN_ID` (the image
tag), declared in `globalEnv`, so the same guard applies inside Turbo's own
hashes.

Before saving, `script/prune-turbo-cache` trims the cache to the entries the job
actually used, which it reads from the run summaries Turbo writes under
`.turbo/runs` (CI sets `TURBO_RUN_SUMMARY`). Turbo never evicts, so without this
the restore/save cycle would grow the archive without bound. Pruning by age
would be wrong: Turbo does not update an entry's mtime on a cache hit, so the
oldest entries are typically the hottest ones.

Because a job's cache is written when it finishes, this shares work only _across
pushes_ to `main`; sharing across the jobs of a single pipeline needs a remote
cache, which is a planned follow-up.

**Tooling scripts:** repo tooling written in TypeScript (`configure-env`,
`generate-circleci-config`) is a shell `bin/` in the package that owns it (e.g.
`libs/monorepo-utils/bin/generate-circleci-config`,
`libs/utils/bin/configure-env`), which runs the CLI's `src/` file directly with
`node`. The CLI logic lives in `src/` so it's type-checked and linted like the
rest of the package (excluded from coverage). Root `package.json` points the
`pnpm -w <name>` scripts straight at those bins, so the tools work from a fresh
checkout without a build.

## Testing

- **Framework:** Vitest
- **Coverage:** 100% line and branch coverage required (Istanbul provider);
  deliberate gaps carry `@coverage-exclude`/`@coverage-defer` directives
  enforced by `coverage-check` (see Running Tests). Do not add `istanbul ignore`
  hints.
- **React Testing:** @testing-library/react
- **Property-based:** fast-check
- **E2E:** Playwright (in apps with `playwright/` directories)
- **Test location:** Co-located with source files as `*.test.ts` / `*.test.tsx`

### Key Test Libraries

| Library                                 | Location                                 | Purpose                                                                         |
| --------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------- |
| `mockFunction`                          | `@votingworks/test-utils`                | Strict mock with ordered call expectations and `.assertComplete()`              |
| `createMockClient<Api>()`               | `@votingworks/grout-test-utils`          | Grout API client mocking (each method is a `mockFunction`)                      |
| `MockUsbDrive` / `createMockUsbDrive()` | `@votingworks/usb-drive/mocks`           | Mock USB drive with `insertUsbDrive()`/`removeUsbDrive()`                       |
| `mockBaseLogger()` / `mockLogger()`     | `@votingworks/logging` (in `test_utils`) | Mock loggers with vitest mock functions                                         |
| Election fixtures                       | `@votingworks/fixtures`                  | Election definitions, CVR data, ballot images (`electionGeneralFixtures`, etc.) |
| `@votingworks/test-utils`               | `libs/test-utils`                        | Shared helpers: `mockFunction`, auth mocking, timer utilities, election helpers |

### Frontend Test Patterns

Each app has a custom render helper at
`apps/<app>/frontend/test/react_testing_library.tsx`:

```typescript
export const render = makeRender(onTestFinished);
```

Typical frontend test structure:

```typescript
import { expect, test, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '../test/react_testing_library';

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

test('renders component', async () => {
  apiMock.expectGetSomeData().resolves(someData);
  render(<MyComponent apiClient={apiMock.mockApiClient} />);
  await screen.findByText('expected text');
});
```

Each app defines its own `createApiMock()` helper (in
`test/helpers/mock_api_client.tsx`) wrapping `createMockClient<Api>()`.

### Backend Test Patterns

Backend tests typically create a full app instance with mocked dependencies:

```typescript
const mockAuth = buildMockInsertedSmartCardAuth(vi.fn);
const mockUsbDrive = createMockUsbDrive();
const logger = mockBaseLogger({ fn: vi.fn });
const app = buildApp({
  auth: mockAuth,
  logger,
  usbDrive: mockUsbDrive.usbDrive,
});
const apiClient = grout.createClient<Api>({
  baseUrl: `http://localhost:${port}/api`,
});
```

### mockFunction Usage

`mockFunction` from `@votingworks/test-utils` enforces strict call ordering:

```typescript
const fn = mockFunction('myFn');
fn.expectCallWith(arg1, arg2).returns(result); // single expected call
fn.expectRepeatedCallsWith(arg).resolves(result); // repeated calls
fn.assertComplete(); // verify all expected calls were made (usually in afterEach)
```

## Code Style

- **Formatter:** oxfmt (Prettier-compatible; config in `.oxfmtrc.jsonc`): single
  quotes, trailing commas (es5), semicolons, 80 columns, prose wrap always
- **oxlint and ESLint:** `pnpm lint` runs both. ESLint runs only the rules that
  need the type checker, oxlint the rest; both include custom rules from
  `eslint-plugin-vx` (based on Google TypeScript Style Guide)
- **Stylelint:** standard config with styled-components support
- **Pre-commit hooks:** Husky + lint-staged (auto-formats and lints staged
  files)

### Key Style Rules

When reviewing code, don't flag violations of rules that a linter or the
formatter enforces (e.g. array syntax): CI already catches them, and the lint
rule, not this summary, is the source of truth.

- **Named exports only** — no default exports (except Storybook stories)
- **Function declarations** — use `function foo() {}` for named functions, not
  arrow function expressions
- **`const` by default** — only use `let` when reassignment is needed
- **Interfaces over type aliases** — name an object shape with `interface`, not
  `type`; inline object types (e.g. in a return type) are fine
- **Array syntax** — use `T[]` when `T` is a plain name (`string[]`,
  `Foo.Bar[]`) and `Array<T>` otherwise (`Array<{ id: string }>`,
  `Array<PropertyKey[]>`). Enforced by `vx/gts-array-type-style`.
- **File naming** — snake_case for all module files (e.g. `app_root.tsx`,
  `use_language_controls.ts`)
- **Constants** — UPPER_CASE for module-level constants
- **No floating promises** — all promises must be awaited or explicitly voided
  (`void somePromise()`)
- **Exhaustive switches** — use `switch`/`case` with `throwIllegalValue` from
  `@votingworks/basics` for discriminated unions instead of `if`/`else` chains
- **Error handling** — fail fast for unexpected errors: unexpected errors should
  crash the application (throw an exception) to ensure early detection and
  prevent undefined behavior. Expected errors resulting from user behavior or
  known external conditions should be handled with `Result<T, E>` from
  `@votingworks/basics` to present actionable error messages to the user.
  Expected errors should always be logged.
- **Logging** — all user actions and expected errors should be logged. Don't
  catch unexpected errors just to log them. Use `@votingworks/logging` for
  structured log events.
- **Domain types over primitives** — use domain types like `ContestId`,
  `PrecinctId`, etc. instead of plain `string`
- **Prefer existing utilities** — use utility functions from
  `@votingworks/basics` (e.g. `range`, `iter`, `groupBy`) rather than verbose JS
  idioms (e.g. `Array.from`)
- **Readonly** — mark properties as `readonly` when they aren't reassigned
- **React** — functional components only, with hooks; components return
  `JSX.Element`
- **Styled-components** — for all CSS-in-JS styling
- **No shell-interpreted child processes** — never use `exec` or `execSync` from
  `node:child_process`, and never pass a `shell` option to any `child_process`
  function; both run the command through `/bin/sh`, which invites command
  injection. Pass the program and an argument array to `spawn`, `execFile`, or
  the `exec` helper in `libs/usb-drive/src/exec.ts`. Enforced by
  `vx/no-shell-child-process`.
- **Do not add comments** where the code is self-evident or self-documenting.
  Only add comments where the logic is non-obvious or requires context that
  isn't clear from the code itself.

## Package Naming Conventions

All packages are scoped under `@votingworks/`. The naming pattern maps directly
to the directory structure:

| Shorthand                            | Package Name                        | Directory                    |
| ------------------------------------ | ----------------------------------- | ---------------------------- |
| VxAdmin / admin-frontend             | `@votingworks/admin-frontend`       | `apps/admin/frontend/`       |
| VxAdmin backend / admin-backend      | `@votingworks/admin-backend`        | `apps/admin/backend/`        |
| VxMark / mark-frontend               | `@votingworks/mark-frontend`        | `apps/mark/frontend/`        |
| VxCentralScan / central-scan-backend | `@votingworks/central-scan-backend` | `apps/central-scan/backend/` |
| VxHub / hub-frontend                 | `@votingworks/hub-frontend`         | `apps/hub/frontend/`         |

**General pattern:**

- Directory: `apps/<app-name>/<frontend|backend>/`
- Package: `@votingworks/<app-name>-<frontend|backend>`
- "Vx" prefix names (VxMark, VxScan, VxAdmin, etc.) refer to the app and can
  mean either frontend or backend depending on context
- Libs: `libs/<lib-name>/` → `@votingworks/<lib-name>`

## Frontend-Backend API Pattern (Grout)

Every app uses `@votingworks/grout` for type-safe RPC between frontend and
backend. The pattern is consistent across all apps:

### Backend: Define the API (`apps/<app>/backend/src/app.ts`)

```typescript
function buildApi(context: {
  auth: Auth;
  workspace: Workspace;
  logger: Logger;
}) {
  return grout.createApi({
    getAuthStatus() {
      return context.auth.getAuthStatus();
    },
    async saveSetting(input: { key: string; value: string }) {
      context.workspace.store.setSetting(input.key, input.value);
    },
    // Spread shared API builders
    ...createSystemCallApi({ logger, usbDrive }),
    ...createUiStringsApi({ logger, store }),
  });
}

// Export the type for the frontend (type-only)
export type Api = ReturnType<typeof buildApi>;

// Mount on Express
app.use('/api', grout.buildRouter(api, express));
```

### Frontend: Consume the API (`apps/<app>/frontend/src/api.ts`)

```typescript
import type { Api } from '@votingworks/mark-backend';

export type ApiClient = grout.Client<Api>;

export function createApiClient(): ApiClient {
  return grout.createClient<Api>({ baseUrl: '/api' });
}

// Wrap each method with react-query
export const getAuthStatus = {
  queryKey(): QueryKey {
    return ['getAuthStatus'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getAuthStatus());
  },
} as const;

export const saveSetting = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.saveSetting, {
      async onSuccess() {
        await queryClient.invalidateQueries(getAuthStatus.queryKey());
      },
    });
  },
} as const;
```

### Key Points

- API methods take a single object argument (named parameters) and can be sync
  or async
- The `Api` type is exported from the backend and imported as `type` in the
  frontend — this provides end-to-end type safety
- Frontend wraps each API method as a react-query `useQuery` (reads) or
  `useMutation` (writes)
- Shared API builders (`createSystemCallApi`, `createUiStringsApi`) are spread
  into every app's API
- Each app provides its API client via React context (`ApiClientContext` /
  `ApiProvider`)

## CI (CircleCI)

CI runs on CircleCI (`.circleci/config.yml`), not GitHub Actions — the two
`.github/workflows/` files are unrelated. Every branch push builds; a PR is not
required. One push creates two pipelines: a setup pipeline whose `select-jobs`
job runs `script/ci-select-jobs`, then a continuation pipeline holding only the
jobs for packages `turbo ls --affected` reports since the branch's merge base
with `main` (every job on `main`, or when `.circleci/` or `script/` changes).
Turbo only knows `package.json` dependencies, so a package tested through
another one (e.g. integration tests driving their app) must declare it. Packages
that build against the root Cargo workspace list its `Cargo.toml`/`Cargo.lock`
as Turbo inputs, which also selects them when those files change. GitHub
requires only the `ci-passed` job, which waits on every selected job, since
unselected jobs post no status. Its status context is `ci/circleci: ci-passed`.

### Status

With a PR: `gh pr checks <pr>` (add `--watch` to follow it).

Without a PR, always pass `per_page=100`:

```sh
gh api "repos/votingworks/vxsuite/commits/<sha>/status?per_page=100" \
  --jq '.state, (.statuses[] | select(.state != "success") | .context)'
```

The default page size is 30 and this repo posts ~62 statuses, so omitting
`per_page` silently truncates — a truncated page can read green while a failure
sits on page 2. CircleCI reports _statuses_, not check runs; `.../check-runs`
returns nothing here.

### Logs

The project is public, so the CircleCI API needs no token:

```sh
curl -s "https://circleci.com/api/v2/project/gh/votingworks/vxsuite/pipeline?branch=<urlencoded>" \
  | jq -r '.items[] | "\(.number) \(.id) \(.vcs.revision[0:10])"'
curl -s "https://circleci.com/api/v2/pipeline/<pipeline-id>/workflow" \
  | jq -r '.items[] | "\(.name) \(.id) \(.status)"'
curl -s "https://circleci.com/api/v2/workflow/<workflow-id>/job" \
  | jq -r '.items[] | select(.status != "success") | "\(.name) job=\(.job_number)"'
curl -s "https://circleci.com/api/v1.1/project/github/votingworks/vxsuite/<job-number>" > /tmp/job.json
jq -r '.steps[].actions[] | select(.status != "success") | .output_url' /tmp/job.json
curl -s "<output-url>" | jq -r '.[].message' | sed 's/\x1b\[[0-9;]*m//g'
```

Three things that yield empty or misleading output:

- A pipeline can hold more than one workflow (e.g. `test` plus a separately
  sharded job), so iterate all workflows rather than taking `.items[0]`.
- Select failing steps with `.status != "success"`, not `.failed == true` or a
  non-zero `.exit_code`. A step killed by the 10-minute no-output timeout has
  `status: "timedout"` with both of those null, so an exit-code filter finds
  nothing and the job looks like it has no failing step.
- `output_url` is a short-lived presigned S3 URL — fetch it immediately after
  reading the job JSON, never from a saved earlier response.

## Pull Requests

When creating PRs, use the repo template at `.github/pull_request_template.md`.

## Key Conventions

- All shared types live in `@votingworks/types`
- Use `@votingworks/grout` for frontend-backend API communication
- Database access uses `@votingworks/db` (wraps better-sqlite3)
- Use `@votingworks/basics` for utility functions (Result types, assert, etc.)
- UI components should use `@votingworks/ui` shared library with
  styled-components
- **Voter-facing strings** — All voter-facing text in VxMark, VxScan, and
  VxMarkScan must use `appStrings` from `@votingworks/ui` (defined in
  `libs/ui/src/ui_strings/app_strings.tsx`) to support internationalization.
  Never hardcode voter-facing strings directly in components.

## Comments

Do NOT write code comments. Make the code self-documenting.

Exceptions can be made for:

- Magic constants
- Required doc strings. Still be extremely concise in these cases.

Do flag to engineers in Claude console output points of complexity that may
merit a human-written comment.
