import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { DateWithoutTime } from '@votingworks/basics';
import { makeTemporaryDirectory } from '@votingworks/fixtures';
import { LogEventId, mockBaseLogger } from '@votingworks/logging';
import { DEFAULT_SYSTEM_SETTINGS, LanguageCode } from '@votingworks/types';
import { Store } from '../store.ts';
import {
  buildElectionPackage,
  failInterruptedElectionPackageBuilds,
} from './election_package.ts';

vi.mock(import('node:fs/promises'), async (importActual) => {
  const actual = await importActual();
  return { ...actual, rm: vi.fn(actual.rm) };
});

function createFinalizedElection(store: Store): void {
  store.electionDefinition.createInProgressElection(
    {
      electionId: 'design-election',
      type: 'general',
      primaryType: null,
      date: new DateWithoutTime('2026-11-03'),
      title: '',
      state: 'DEMO',
      jurisdictionName: '',
      seal: '',
      languageCodes: [LanguageCode.ENGLISH],
    },
    DEFAULT_SYSTEM_SETTINGS,
    'VxDefaultBallot'
  );
  store.electionDefinition.finalizeElection('design-election');
}

test('failInterruptedElectionPackageBuilds fails and logs builds left running and deletes their files', async () => {
  const store = Store.memoryStore(makeTemporaryDirectory());
  const logger = mockBaseLogger({ fn: vi.fn });
  const scratchPath = store.getElectionDefinitionScratchPath();
  const outputPath = join(
    store.getElectionDefinitionFilesPath(),
    'design-election'
  );

  mkdirSync(scratchPath, { recursive: true });
  await failInterruptedElectionPackageBuilds({ store, logger });
  expect(logger.log).not.toHaveBeenCalled();
  expect(existsSync(scratchPath)).toEqual(false);

  createFinalizedElection(store);
  mkdirSync(scratchPath, { recursive: true });
  writeFileSync(join(scratchPath, 'ballot.pdf'), '');
  mkdirSync(outputPath, { recursive: true });
  writeFileSync(join(outputPath, 'official-ballots.zip'), '');
  await failInterruptedElectionPackageBuilds({ store, logger });
  expect(existsSync(scratchPath)).toEqual(false);
  expect(existsSync(outputPath)).toEqual(false);
  expect(
    store.electionDefinition.getElectionPackage('design-election')
  ).toEqual({
    status: 'failed',
    error:
      'VxAdmin restarted before finalizing finished. Finalize the election again to retry.',
  });
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ElectionDefinitionElectionPackageBuilt,
    'system',
    {
      message:
        'Error building the election package for election definition design-election: VxAdmin restarted before finalizing finished. Finalize the election again to retry.',
      disposition: 'failure',
    }
  );
});

test('a build whose setup fails is marked failed and logged instead of rejecting', async () => {
  vi.stubEnv('VX_MACHINE_STATE', 'unsupported');
  const store = Store.memoryStore(makeTemporaryDirectory());
  const logger = mockBaseLogger({ fn: vi.fn });
  createFinalizedElection(store);

  await buildElectionPackage({ store, logger, electionId: 'design-election' });
  expect(
    store.electionDefinition.getElectionPackage('design-election')
  ).toEqual({
    status: 'failed',
    error:
      'An unexpected error occurred. Finalize the election again to retry.',
  });
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ElectionDefinitionElectionPackageBuilt,
    'system',
    expect.objectContaining({ disposition: 'failure' })
  );
  vi.unstubAllEnvs();
});

test('a build whose output cleanup fails is still marked failed and logged', async () => {
  vi.stubEnv('VX_MACHINE_STATE', 'unsupported');
  const store = Store.memoryStore(makeTemporaryDirectory());
  const logger = mockBaseLogger({ fn: vi.fn });
  createFinalizedElection(store);
  vi.mocked(rm).mockRejectedValueOnce(
    new Error('EBUSY: resource busy or locked')
  );

  await expect(
    buildElectionPackage({ store, logger, electionId: 'design-election' })
  ).rejects.toThrow('EBUSY: resource busy or locked');
  expect(
    store.electionDefinition.getElectionPackage('design-election')
  ).toEqual({
    status: 'failed',
    error:
      'An unexpected error occurred. Finalize the election again to retry.',
  });
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ElectionDefinitionElectionPackageBuilt,
    'system',
    expect.objectContaining({ disposition: 'failure' })
  );
  vi.unstubAllEnvs();
});

test('a build that no longer owns the election package leaves it and its files alone', async () => {
  vi.stubEnv('VX_MACHINE_STATE', 'unsupported');
  const store = Store.memoryStore(makeTemporaryDirectory());
  const logger = mockBaseLogger({ fn: vi.fn });
  createFinalizedElection(store);
  store.electionDefinition.failElectionPackage('design-election', 'earlier');
  const outputPath = join(
    store.getElectionDefinitionFilesPath(),
    'design-election'
  );
  mkdirSync(outputPath, { recursive: true });

  await buildElectionPackage({ store, logger, electionId: 'design-election' });
  expect(
    store.electionDefinition.getElectionPackage('design-election')
  ).toEqual({ status: 'failed', error: 'earlier' });
  expect(existsSync(outputPath)).toEqual(true);
  expect(logger.log).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
});
