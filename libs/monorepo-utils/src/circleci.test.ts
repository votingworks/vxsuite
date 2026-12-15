import { expect, test } from 'vitest';
import { join } from 'node:path';
import { assertDefined } from '@votingworks/basics';
import {
  CIRCLECI_CONFIG_PATH,
  CIRCLECI_CONTINUE_CONFIG_PATH,
  CIRCLECI_JOB_SELECTION_PATH,
  type JobSelection,
  generateAllConfigs,
} from './circleci.ts';
import { getWorkspacePackageInfo } from './pnpm.ts';

const root = join(import.meta.dirname, '../../..');
const configs = generateAllConfigs(getWorkspacePackageInfo(root));
const setupConfig = assertDefined(configs.get(CIRCLECI_CONFIG_PATH));
const continueConfig = assertDefined(
  configs.get(CIRCLECI_CONTINUE_CONFIG_PATH)
);
const jobSelection = JSON.parse(
  assertDefined(configs.get(CIRCLECI_JOB_SELECTION_PATH))
) as JobSelection;

test('setup config only selects jobs', () => {
  expect([...configs.keys()]).toEqual([
    CIRCLECI_CONFIG_PATH,
    CIRCLECI_CONTINUE_CONFIG_PATH,
    CIRCLECI_JOB_SELECTION_PATH,
  ]);
  expect(setupConfig).toContain('setup: true');
  expect(setupConfig).toContain('script/ci-select-jobs');
  expect(setupConfig).not.toContain('test-libs-basics');
});

test('continue config defines every job but no workflows', () => {
  expect(continueConfig).toContain('test-libs-basics:');
  expect(continueConfig).toContain('test-rust-crates:');
  expect(continueConfig).toContain('test-apps-pollbook-backend:');
  expect(continueConfig).not.toContain('workflows:');
  expect(continueConfig).toContain('ci-passed:');
  expect(jobSelection.passedJob).toEqual('ci-passed');
});

test('job selection maps package directories to their test jobs', () => {
  const { packageJobs } = jobSelection;
  expect(packageJobs['libs/basics']).toEqual('test-libs-basics');
  expect(packageJobs['apps/pollbook/backend']).toEqual(
    'test-apps-pollbook-backend'
  );
  expect(packageJobs['script']).toBeUndefined();
  expect(jobSelection.rustJob).toEqual('test-rust-crates');
  function affectedBy(path: string): string[] {
    return Object.entries(jobSelection.externalInputs)
      .filter(([pattern]) => new RegExp(pattern).test(path))
      .flatMap(([, names]) => names);
  }
  expect(affectedBy('Cargo.lock')).toContain('@votingworks/fs');
  expect(affectedBy('Cargo.lock')).not.toContain(
    '@votingworks/ballot-interpreter'
  );
  expect(affectedBy('apps/mark-scan/daemon-utils/src/lib.rs')).toContain(
    '@votingworks/mark-scan-pat-device-input'
  );
  expect(affectedBy('libs/logging/rust/src/lib.rs')).toContain(
    '@votingworks/pollbook-barcode-scanner-daemon'
  );
  expect(affectedBy('clippy.toml')).toContain('@votingworks/logging-utils');
  expect(affectedBy('.env.local')).toContain('@votingworks/admin-frontend');
  expect(affectedBy('.envrc/x')).toEqual([]);
  expect(affectedBy('libs/fs/rust/src/lib.rs')).toEqual([]);
  expect('libs/types-rs/src/election.rs').toMatch(
    new RegExp(jobSelection.rustPattern)
  );
  for (const path of [
    'Cargo.lock',
    'clippy.toml',
    'rustfmt.toml',
    '.cargo/config.toml',
  ]) {
    expect(path).toMatch(new RegExp(jobSelection.rustPattern));
  }
  expect('libs/types/src/election.ts').not.toMatch(
    new RegExp(jobSelection.rustPattern)
  );
});
