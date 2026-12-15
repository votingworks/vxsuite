import { extractErrorMessage } from '@votingworks/basics';
import { type BaseLogger, LogEventId } from '@votingworks/logging';
import type { TaskController } from './task_controller.ts';

/** Resolves after `ms`, or as soon as `signal` aborts, leaving no listeners behind. */
function sleepUntilAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish);
    timer = setTimeout(finish, ms);
  });
}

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

  // Subscribe to the stop promise once; racing each sleep against it would
  // retain a reaction per iteration until the task stops.
  const stopped = new AbortController();
  void task.waitUntilIsStopped().then(() => stopped.abort());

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

    if (task.isStopped()) break;
    await sleepUntilAborted(intervalMs, stopped.signal);
  }

  const reason = await task.waitUntilIsStopped();
  logger.log(LogEventId.BackgroundTaskCancelled, 'system', {
    message: `${name} stopping. Reason: ${reason}`,
  });
}
