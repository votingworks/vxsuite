---
name: fix-flaky-tests
description:
  Find tests that flaked in VxSuite's CircleCI in the last week, work out why
  each one flakes, and put each fix on its own branch with a summary of all the
  branches. Use whenever the user asks to review, check, triage, investigate or
  fix flaky or intermittently failing tests, mentions the CircleCI Insights
  tests page, or asks why a test "failed on CI but passed on rerun", even if
  they name only one test. Requires the CircleCI MCP connector.
---

# Fix Flaky Tests

The goal is one reviewable branch per fix, each with a cause the user can
believe: reproduced where possible, and labelled as inferred where not. A raised
timeout with no explanation is not a fix.

## 0. Before starting

### Check the CircleCI connector

This skill gets all its CI data from the CircleCI MCP connector
(`mcp__circleci__*` tools). Load `mcp__circleci__list_flaky_tests` with
ToolSearch. If it isn't there, stop and tell the user to connect it from an
interactive session, since the sign-in can't be done from a background one:

```sh
claude mcp add --transport http circleci https://mcp.circleci.com/v1/mcp
```

then `/mcp`, pick `circleci`, and Authenticate.

Things to know about the connector:

- The project is `gh/votingworks/vxsuite`.
- **Every id is a UUID**, and run, workflow and job ids are not interchangeable.
  Nothing accepts a job number or a CircleCI web URL. When the user pastes a
  URL, find the run through `list_flaky_test_occurrences` or
  `list_runs {project, branch}` instead.
- It acts as the user. Reading is free. `rerun_workflow`, `trigger_run` and
  `cancel_workflow` change shared CI, so ask before calling them, as for
  `git push`.
- It ships its own playbooks. `get_skill {skill: "debug-failing-run"}` is worth
  loading when a run failed for a reason other than a test.

### Check out current `main`

Do this once, before anything else, and don't pull, fetch-and-merge or switch
the base again for the rest of the run.

1. Run `git status --porcelain -uno` and ignore untracked files. If tracked
   files are modified or staged, someone's work is in this checkout: don't
   switch, stash or build. Do the evidence collection (step 1) only and report
   that the checkout was busy. Being on another branch is not a reason to stop,
   since its commits stay on that branch, and neither is other worktrees being
   busy.
2. Record `git rev-parse HEAD` as the old HEAD, then move to the latest `main`
   and record the result as the base for the run:

   ```sh
   git fetch origin main
   git switch --detach origin/main
   git rev-parse HEAD
   ```

   Use a detached HEAD rather than `git switch main` or `git pull`. Sessions
   often run in a linked worktree, where `git switch main` fails because the
   main checkout already has `main`, and `git pull` would merge into whatever
   branch happened to be checked out.

3. Install dependencies if `node_modules` is missing (a fresh worktree) or
   `git diff --name-only <old HEAD> HEAD` lists `pnpm-lock.yaml`: run
   `pnpm install --frozen-lockfile` from the repo root. pnpm hard-links from the
   shared store, so if Bash runs in a sandbox the install has to run outside it;
   a sandboxed install creates a stray project-local store. If the install
   fails, or reports that `node_modules` is linked from a different store and
   must be removed, don't remove anything or retry another way. Do the evidence
   collection only and report the error.

`changes-on-main.sh` (step 1) fetches `origin/main` again, which moves the
`origin/main` ref but not the checkout. Use the recorded base commit, not
`origin/main`, whenever later steps return to the base.

## 1. Collect the evidence

**Only look at the last 7 days**, unless the user names a different window or a
specific test. Older flakes are mostly already fixed or no longer reproducible
on current `main`, and chasing them wastes the run. Get the cutoff with
`date -u -d '7 days ago' +%Y-%m-%dT%H:%M:%SZ`.

1. **List the flaky tests:**
   `list_flaky_tests {project: "gh/votingworks/vxsuite", days: 7}`. A flaky test
   is one that failed and then passed in the same pipeline. Entries carry
   `job_name`, `classname`, `test_name` and `times_flaked` in the window, but no
   ids. For the ids and failure messages, call `list_flaky_test_occurrences`
   with the entry's `workflow_name`, `job_name`, `file`, `classname` and
   `test_name` (pass `file` empty when the entry's is): each occurrence has a
   `job_id`, `run_id`, `job_started_at` and the start of the message.
2. **Count the older flakes** for the summary with the same call and `days: 90`,
   minus the ones in the window. The list stops at 20 tests; when it says
   `truncated`, report the count as "at least N".
3. **List failures on `main` that nobody reran**, which the flaky list misses:
   `list_runs {project, branch: "main", status: "failed", limit: 20}`, keep the
   runs created after the cutoff, then `get_run_failure_report {run}` for each.

If nothing flaked or failed inside the window, say so and stop.

4. **Skip work already under way.** Look for an existing branch or open PR for
   each candidate: `git branch -a --list '*fix-flaky*'`, `git worktree list`,
   and `gh pr list --state open --search flaky`. Read the branch's diff to check
   it covers this test's mechanism, not just the same package. A covered test
   gets a line in the summary naming the branch or PR.
5. **Group by `job_id` before going further.** Many tests flaking in one job run
   almost always share one cause, usually a stalled or starved container.
6. **For each distinct job:**
   - `list_job_tests {job}` returns the failing tests with their messages.
   - `list_job_tests {job, all: true, filter: ["classname=<file>"]}` gives
     `run_time` for the passing tests too. Compared with a normal run of the
     same job, this shows whether everything slowed down or only one test did.
   - `get_job_resource_usage {job, samples: 60}` shows whether the container was
     starved. Read `peak_percent_of_limit`: memory near 100% is an out-of-memory
     kill, and CPU well over 100% means the job was oversubscribed and
     throttled. Samples are 15 seconds apart, so a stall of a few seconds will
     not show as a gap; use this to rule causes in or out, not to time the
     stall.
   - `get_job {job}` and then `get_job_logs {job, tail_lines: 100}` only when
     the tests don't explain it, such as a step that timed out.
7. **Get the failing commit** for each flake from `get_run {run}`:
   `references.event.attributes.vcs.revision` and `.branch`.

Then sort the candidates before investigating:

- **Drop what isn't a test flake.** A failed job with no failing test is a
  build, lint or infrastructure failure: `get_job` names the step. Report it,
  but it gets no branch unless the cause is in the repo (for example a setup
  step with no retry). A run where `validate-monorepo` also failed was probably
  broken, not flaky.
- **Check whether `main` already has the fix.** Flakes are often recorded on
  branches that predate one. From the repo root, pipe one line per job to the
  bundled script:

  ```sh
  bash .claude/skills/fix-flaky-tests/scripts/changes-on-main.sh <<'EOF'
  test-apps-scan-backend 98124e977e src/app_export.test.ts src/app_polls.test.ts
  test-apps-hub-backend 2026-11-09 src/app.results.test.ts
  EOF
  ```

  Each line is the CI job name, the failing revision (or the failure date when
  the commit isn't available), and the failing test files as CircleCI reports
  them in `classname`. The script fetches `origin/main` and lists the commits
  that reached `main` after the failing commit: flake-related ones in the
  package first, then other changes to those test files and the package's
  `test/` helpers. Treat these as leads, not proof:
  - Read the commit and decide whether it addresses this failure's mechanism. A
    refactor that touched the file is not a fix.
  - Check that the test hasn't flaked again since that commit merged, using the
    occurrences' `job_started_at`.
  - A fix in a shared library (`libs/backend`, `libs/grout`) is outside the
    package and won't be listed, so search `git log origin/main` for it when the
    failure is in shared code.
  - When it matters, confirm by reproducing the old behaviour with the candidate
    fix reverted in a scratch copy of the test.

  A test that is already fixed gets a line in the summary naming the commit, not
  a branch.

## 2. Prepare the checkout

The checkout is on the base commit from step 0. Leave it there until the work is
done. A pull in the middle changes the lockfile, which makes the next `pnpm`
script reinstall `node_modules` into a stray `.pnpm-store/` and leaves every
dependency build stale under the running tests.

Build the affected packages once, before any tests run:

```sh
pnpm exec turbo run build:self --filter=@votingworks/<pkg> [--filter=...]
```

After that, nothing runs Turbo until verification. Turbo's `rm -rf build` breaks
any test running against that package at the time.

## 3. Investigate, one subagent per package

Packages don't share files, so subagents can share the one checkout. Run them in
parallel. With only one package to look at, investigate it yourself instead,
following the same rules. Give each subagent:

- The failure messages, test timings and resource usage collected in step 1, the
  job id, and the branch and commit it failed on. A subagent with the connector
  can read more itself; one without it works from what it's given.
- **Its own package to edit and nothing else.** A fix that belongs in a shared
  library is reported as a proposed diff, not applied.
- **How to run tests:** `pnpm test:run:self <file> -t "<name>"` from the package
  directory, with `pnpm_config_verify_deps_before_run=error` exported so pnpm
  fails instead of installing. No `pnpm test:run`, `pnpm lint`, `pnpm build` or
  `turbo`.
- **No changes to git state or CI:** no commit, branch, stash, pull or merge,
  and no reruns or triggered runs.
- **Its own CPU cores and temp directory**, for example
  `taskset -c 2,3 pnpm test:run:self ...` and `$TMPDIR/flaky-<package>/`.
  Otherwise one agent's load test skews another's timings and they overwrite
  each other's scripts.
- **Clean-up that survives a killed command.** Bound any load with `timeout`,
  record the PIDs it starts and kill those, never `pkill -f` a pattern (it can
  match the shell running it and kill the clean-up with it). Remove scratch test
  files with a `trap`, since a scratch test left in `src/` runs in the full
  suite later.
- The project rules: no code comments, don't weaken assertions, keep the diff
  small.
- What to report: the cause with a confidence level, what was reproduced versus
  inferred, files changed, pass and fail counts before and after, and anything
  tried that didn't pan out.

Start by **timing the failing test on an idle machine.** A test that takes a
large share of its timeout with nothing else running is spending that time
waiting on something, and that wait is usually the lead.

Then **reproduce the mechanism, not just add load.** Busy loops alone rarely
reproduce these. What has worked here:

| Suspected cause                                           | How to force it                                                                                                                                          |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event loop stalled past a deadline                        | Freeze the process group with `SIGSTOP`, then `SIGCONT` after N seconds, or block it with `Atomics.wait` at a chosen point in a scratch copy of the test |
| Slow disk flush (SQLite commits fsync on the main thread) | `LD_PRELOAD` shim that blocks `fsync` for a time window                                                                                                  |
| Assertion racing a background poll                        | Insert a real delay just before the assertion                                                                                                            |
| Fixed delay racing variable-length work                   | Heavy CPU oversubscription on pinned cores                                                                                                               |

When instrumenting a test that uses fake timers, remember that vitest fakes
`Date` and `performance.now()` too, so their timestamps jump with
`vi.advanceTimersByTime`. For wall-clock timings, use a source it doesn't fake,
such as the output of `date +%s%3N` from a child process.

Causes found so far, worth checking first:

- **A real-clock deadline under fake timers.** `AbortSignal.timeout` is not
  faked by vitest, so grout's request timeout runs in real time while the rest
  of the test is on the fake clock.
- **A fixed `setTimeout` standing in for an event**, racing work that spawns
  processes or does I/O. Wait on the actual precondition instead.
- **A request left in flight at teardown** (`void apiClient.something()`). Keep
  the promise and await it. Besides the obvious race, `server.close()` only
  drops connections that are idle when it is called, and `listenForTest` turns
  off server-side keep-alive expiry, so teardown waits for the client's
  keep-alive timeout (about 4 seconds for Node's fetch). That wait runs in real
  time, so CPU load doesn't stretch it; a stall earlier in the test adds to it
  and pushes the test past its timeout.
- **`vi.waitFor` with a wall-clock timeout.** A stalled event loop expires it
  before the first response is read. `backendWaitFor` from
  `@votingworks/test-utils` counts attempts instead.
- **A mock that does less than production** (a `logOut` that doesn't log out),
  leaving a background poll free to change state.
- **Keep-alive socket reuse** against a server started without `listenForTest`.

If the flake is real product behaviour, such as a client that drops its host
after one slow request, fix only the test and report the behaviour and the
options. Whether to change the product is the user's decision.

## 4. Verify on current `main`

When every investigation has finished, check `git status` for stray scratch
files, rebuild once with the command from step 2, then for each package, with
all fixes in the tree:

```sh
pnpm lint:self                                   # type-check and eslint
pnpm exec oxfmt --check <changed files>
CI=true pnpm test:run:self                       # whole suite, with coverage
```

Run the whole suite, not just the changed file. A fix can remove coverage that
the race was providing by accident, and only the coverage check shows it. If the
check fails, run it on unmodified `main` too, so a failure that was already
there isn't blamed on the fix. Cover a newly uncovered line with a direct test
in the same commit.

## 5. One branch per fix

Tests that share a cause and a fix share a branch. Otherwise each flaky test
gets its own. Each branch is one commit on top of the base commit, holding only
that fix's files:

```sh
git switch -c <prefix>/fix-flaky-<package>-<short-name>
git add <that fix's files>
git commit --no-verify -m "Fix flaky <app> <what the test checks> test"
git switch --detach <base commit>
```

- Use the branch prefix the user's own branches use (see `git branch`) and a
  single-line commit subject.
- `--no-verify` is fine because step 4 already ran what the hook runs.
- If signing fails from the session, for whatever reason, commit with
  `-c commit.gpgsign=false` and say so, with the error, in the summary.
- Don't push. Ask first.

Leave the checkout clean on the base commit when done, and check that no load
processes are still running.

## 6. Summarize

Lead with the branches, then the detail. State the window covered and the base
commit the branches are on.

1. **Table of branches:** branch, the flaky test it fixes, files changed. Say
   whether they are pushed and whether the commits are signed.
2. **Tests with no branch**, and why: already fixed on `main` by which PR,
   already covered by which existing branch or PR, real breakage, or an
   infrastructure failure and which step. Add one line with the number of older
   flaky tests outside the window that were not looked at.
3. **What each fix does:** cause and change in two or three sentences, then the
   reproduction numbers ("19 of 30 failing before, 30 of 30 after"). Include
   what the resource usage showed. Say plainly when a cause is inferred or a
   flake was not reproduced.
4. **Verification table:** per package, tests passed and coverage result.
5. **CI confirmation.** Most of these fail about once in a hundred runs, so a
   few green runs prove nothing: recommend one normal run per branch, then
   watching `list_flaky_tests` for the test to stop reappearing. Once a branch
   is pushed, offer to rerun its workflow a few times with `rerun_workflow` only
   when the failure rate is high enough for that to show a difference.
6. **What the user needs to do:** sign, push, approve reruns, product decisions,
   cleanup.
7. **Spots that may merit a human-written comment**, since the fixes add none.
