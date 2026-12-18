import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LogEventId, mockBaseLogger } from '@votingworks/logging';
import { runPeriodicTask } from './periodic_task.ts';
import { TaskController } from './task_controller.ts';

const INTERVAL_MS = 1000;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

function run(
  task: TaskController<void, string>,
  step: () => void,
  onPause?: () => void
) {
  const logger = mockBaseLogger({ fn: vi.fn });
  const onError = vi.fn();
  const promise = runPeriodicTask({
    name: 'Test loop',
    task,
    intervalMs: INTERVAL_MS,
    logger,
    step,
    onError,
    onPause,
  });
  return { logger, onError, promise };
}

test('runs the step every interval while running', async () => {
  const task = TaskController.started<string>();
  const step = vi.fn();
  const { promise } = run(task, step);

  await vi.waitFor(() => expect(step).toHaveBeenCalledTimes(1));
  await vi.advanceTimersByTimeAsync(INTERVAL_MS);
  await vi.waitFor(() => expect(step).toHaveBeenCalledTimes(2));

  task.stop('done');
  await promise;
});

test('does not run the step while paused', async () => {
  const task = TaskController.started<string>();
  task.pause();
  const step = vi.fn();
  const { promise } = run(task, step);

  await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);
  expect(step).not.toHaveBeenCalled();

  task.resume();
  await vi.waitFor(() => expect(step).toHaveBeenCalledTimes(1));

  task.stop('done');
  await promise;
});

test('passes step errors to `onError` and keeps running', async () => {
  const task = TaskController.started<string>();
  const error = new Error('step failed');
  const step = vi.fn().mockRejectedValueOnce(error);
  const { logger, onError, promise } = run(task, step);

  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(error));
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.BackgroundTaskFailure,
    'system',
    { disposition: 'failure', message: 'Test loop failed: step failed' }
  );
  await vi.advanceTimersByTimeAsync(INTERVAL_MS);
  await vi.waitFor(() => expect(step).toHaveBeenCalledTimes(2));
  expect(onError).toHaveBeenCalledTimes(1);

  task.stop('done');
  await promise;
});

test('exits and logs when stopped while paused', async () => {
  const task = TaskController.started<string>();
  const step = vi.fn();
  const { logger, promise } = run(task, step);
  await vi.waitFor(() => expect(step).toHaveBeenCalledTimes(1));

  task.pause();
  await vi.advanceTimersByTimeAsync(INTERVAL_MS * 2);
  expect(step).toHaveBeenCalledTimes(1);

  task.stop('shutting down');
  await promise;

  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.BackgroundTaskCancelled,
    'system',
    { message: 'Test loop stopping. Reason: shutting down' }
  );
});

test('does not run the step when paused before the loop first runs', async () => {
  const task = TaskController.started<string>();
  const step = vi.fn();
  const { promise } = run(task, step);
  task.pause();

  await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);
  expect(step).not.toHaveBeenCalled();

  task.stop('done');
  await promise;
});

test('subscribes to the stop promise once, not once per iteration', async () => {
  const task = TaskController.started<string>();
  const waitUntilIsStopped = vi.spyOn(task, 'waitUntilIsStopped');
  const step = vi.fn();
  const { promise } = run(task, step);

  for (let i = 0; i < 5; i += 1) {
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
  }
  await vi.waitFor(() => expect(step.mock.calls.length).toBeGreaterThan(5));
  expect(waitUntilIsStopped).toHaveBeenCalledTimes(1);

  task.stop('done');
  await promise;
});

test('stops promptly while sleeping between steps', async () => {
  const task = TaskController.started<string>();
  const step = vi.fn();
  const { promise } = run(task, step);
  await vi.waitFor(() => expect(step).toHaveBeenCalledTimes(1));

  vi.useRealTimers();
  const start = Date.now();
  task.stop('done');
  await promise;
  expect(Date.now() - start).toBeLessThan(INTERVAL_MS);
});

test('exits without sleeping when the step stops the task', async () => {
  const task = TaskController.started<string>();
  const { promise } = run(task, () => {
    task.stop('done');
  });

  vi.useRealTimers();
  const start = Date.now();
  await promise;
  expect(Date.now() - start).toBeLessThan(INTERVAL_MS);
});

test('calls `onPause` once per pause and reports its errors', async () => {
  const task = TaskController.started<string>();
  const step = vi.fn();
  const error = new Error('pause failed');
  const onPause = vi.fn().mockImplementationOnce(() => {
    throw error;
  });
  const { onError, promise } = run(task, step, onPause);
  await vi.waitFor(() => expect(step).toHaveBeenCalledTimes(1));

  task.pause();
  await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);
  expect(onPause).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledWith(error);

  task.resume();
  await vi.waitFor(() => expect(step).toHaveBeenCalledTimes(2));
  task.pause();
  await vi.advanceTimersByTimeAsync(INTERVAL_MS);
  expect(onPause).toHaveBeenCalledTimes(2);

  task.stop('done');
  await promise;
});
