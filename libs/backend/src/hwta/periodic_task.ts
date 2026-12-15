import { extractErrorMessage, sleep } from '@votingworks/basics';
import { type BaseLogger, LogEventId } from '@votingworks/logging';
import type { TaskController } from './task_controller.ts';

/** Options for {@link runPeriodicTask}. */
export interface PeriodicTaskOptions<State, Product> {
  readonly name: string;
  readonly task: TaskController<State, Product>;
  readonly intervalMs: number;
  readonly logger: BaseLogger;
  readonly step: () => Promise<void> | void;
  readonly onError: (error: unknown) => void;
}

/**
 * Runs `step` every `intervalMs` while `task` is running, until it is stopped.
 * Step errors are logged and passed to `onError`.
 */
export async function runPeriodicTask<State, Product>({
  name,
  task,
  intervalMs,
  logger,
  step,
  onError,
}: PeriodicTaskOptions<State, Product>): Promise<void> {
  logger.log(LogEventId.BackgroundTaskStarted, 'system', {
    message: `${name} starting`,
  });

  while (true) {
    await task.waitUntilIsRunning();
    if (task.isStopped()) break;
    if (!task.isRunning()) continue;

    try {
      await step();
    } catch (error) {
      logger.log(LogEventId.BackgroundTaskFailure, 'system', {
        disposition: 'failure',
        message: `${name} failed: ${extractErrorMessage(error)}`,
      });
      onError(error);
    }

    await Promise.race([sleep(intervalMs), task.waitUntilIsStopped()]);
  }

  const reason = await task.waitUntilIsStopped();
  logger.log(LogEventId.BackgroundTaskCancelled, 'system', {
    message: `${name} stopping. Reason: ${reason}`,
  });
}
