import { type BaseLogger, LogEventId } from '@votingworks/logging';
import { getMachineStateSetting } from './machine_config.ts';
import type { Store } from './store.ts';

/**
 * Unconfigures the machine if its state setting has changed since the
 * workspace's data was created, then records the current state setting.
 */
export async function unconfigureIfMachineStateChanged({
  store,
  logger,
}: {
  store: Store;
  logger: BaseLogger;
}): Promise<void> {
  const machineState = getMachineStateSetting()?.toUpperCase();
  const previousMachineState = store.getMachineState();
  if (machineState === previousMachineState) {
    return;
  }

  const hasData =
    store.getCurrentElectionId() !== undefined ||
    store.electionDefinition.getElectionInfo() !== undefined;
  if (hasData) {
    await store.reset();
    logger.log(LogEventId.ElectionUnconfigured, 'system', {
      message: `The machine was automatically unconfigured due to the machine's configuration state setting being changed from ${previousMachineState ?? 'unset'} to ${machineState ?? 'unset'}.`,
      disposition: 'success',
    });
  }
  store.setMachineState(machineState);
}
