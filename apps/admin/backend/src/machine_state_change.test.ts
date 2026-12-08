import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  electionTwoPartyPrimaryFixtures,
  makeTemporaryDirectory,
} from '@votingworks/fixtures';
import { DEFAULT_SYSTEM_SETTINGS, LanguageCode } from '@votingworks/types';
import { LogEventId, mockBaseLogger } from '@votingworks/logging';
import { Store } from './store.ts';
import { unconfigureIfMachineStateChanged } from './machine_state_change.ts';
import { writeTempElectionZip } from '../test/app.ts';

let store: Store;

beforeEach(() => {
  store = Store.memoryStore(makeTemporaryDirectory());
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function configureElection(): Promise<void> {
  const electionDefinition =
    electionTwoPartyPrimaryFixtures.readElectionDefinition();
  const { electionId } = (
    await store.importElectionPackage({
      packagePath: await writeTempElectionZip({ electionDefinition }),
    })
  ).unsafeUnwrap();
  store.setCurrentElectionId(electionId);
}

function createDraftElection(): void {
  const { election } = electionTwoPartyPrimaryFixtures.readElectionDefinition();
  store.electionDefinition.createInProgressElection(
    {
      electionId: election.id,
      type: election.type,
      primaryType: 'closed',
      date: election.date,
      title: election.title,
      state: election.state,
      jurisdictionName: election.jurisdiction.name,
      seal: election.seal,
      languageCodes: [LanguageCode.ENGLISH],
    },
    DEFAULT_SYSTEM_SETTINGS,
    'VxDefaultBallot'
  );
}

test('records the machine state on an empty workspace without unconfiguring', async () => {
  const logger = mockBaseLogger({ fn: vi.fn });
  vi.stubEnv('VX_MACHINE_STATE', 'demo');

  await unconfigureIfMachineStateChanged({ store, logger });

  expect(store.getMachineState()).toEqual('DEMO');
  expect(logger.log).not.toHaveBeenCalled();
});

test('does nothing when the machine state is unchanged', async () => {
  const logger = mockBaseLogger({ fn: vi.fn });
  vi.stubEnv('VX_MACHINE_STATE', 'DEMO');
  store.setMachineState('DEMO');
  await configureElection();
  createDraftElection();

  await unconfigureIfMachineStateChanged({ store, logger });

  expect(store.getCurrentElectionId()).toBeDefined();
  expect(store.electionDefinition.getElectionInfo()).toBeDefined();
  expect(logger.log).not.toHaveBeenCalled();
});

test('keeps an election configured after a manual unconfigure', async () => {
  const logger = mockBaseLogger({ fn: vi.fn });
  vi.stubEnv('VX_MACHINE_STATE', 'NH');
  store.setMachineState('NH');
  await configureElection();
  await store.reset();
  await configureElection();

  await unconfigureIfMachineStateChanged({ store, logger });

  expect(store.getCurrentElectionId()).toBeDefined();
  expect(logger.log).not.toHaveBeenCalled();
});

test('unconfigures a configured election when the machine state changes', async () => {
  const logger = mockBaseLogger({ fn: vi.fn });
  vi.stubEnv('VX_MACHINE_STATE', 'NH');
  store.setMachineState('DEMO');
  await configureElection();

  await unconfigureIfMachineStateChanged({ store, logger });

  expect(store.getCurrentElectionId()).toBeUndefined();
  expect(store.getMachineState()).toEqual('NH');
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ElectionUnconfigured,
    'system',
    {
      message:
        "The machine was automatically unconfigured due to the machine's configuration state setting being changed from DEMO to NH.",
      disposition: 'success',
    }
  );
});

test('deletes a draft election definition when the machine state changes', async () => {
  const logger = mockBaseLogger({ fn: vi.fn });
  vi.stubEnv('VX_MACHINE_STATE', 'DEMO');
  createDraftElection();

  await unconfigureIfMachineStateChanged({ store, logger });

  expect(store.electionDefinition.getElectionInfo()).toBeUndefined();
  expect(store.getMachineState()).toEqual('DEMO');
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ElectionUnconfigured,
    'system',
    {
      message:
        "The machine was automatically unconfigured due to the machine's configuration state setting being changed from unset to DEMO.",
      disposition: 'success',
    }
  );
});

test('treats an unset machine state as a change', async () => {
  const logger = mockBaseLogger({ fn: vi.fn });
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('VX_MACHINE_STATE', undefined);
  store.setMachineState('DEMO');
  await configureElection();

  await unconfigureIfMachineStateChanged({ store, logger });

  expect(store.getCurrentElectionId()).toBeUndefined();
  expect(store.getMachineState()).toBeUndefined();
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ElectionUnconfigured,
    'system',
    {
      message:
        "The machine was automatically unconfigured due to the machine's configuration state setting being changed from DEMO to unset.",
      disposition: 'success',
    }
  );
});
