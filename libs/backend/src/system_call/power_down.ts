import { LogEventId, type Logger } from '@votingworks/logging';
import { execFile } from '../exec.ts';
import { intermediateScript } from '../intermediate_scripts.ts';

/**
 * Powers down the machine.
 */
export async function powerDown(logger: Logger): Promise<void> {
  await logger.logAsCurrentRole(LogEventId.PowerDown, {
    message: 'User powered down the machine.',
  });

  void execFile('sudo', [intermediateScript('power-down')]);
}
