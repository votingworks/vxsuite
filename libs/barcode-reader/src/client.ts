import { type BaseLogger, LogEventId } from '@votingworks/logging';
import { Worker } from 'node:worker_threads';
import { EventEmitter } from 'node:events';
import util from 'node:util';

import { sleep, throwIllegalValue } from '@votingworks/basics';
import type { BarcodeReader, WorkerMessage } from './types.ts';

/** Reads a USB HID POS barcode reader through a monitor worker thread. */
export class BarcodeClient
  extends EventEmitter<{
    error: [Error];
    scan: [Uint8Array];
  }>
  implements BarcodeReader
{
  private worker: Worker;
  private restartAttemptCount = 0;
  private isConnected = false;

  private readonly logger: BaseLogger;

  constructor(logger: BaseLogger) {
    super();
    this.logger = logger;

    this.worker = this.start();
  }

  private readonly onError = (err: Error) => this.emit('error', err);

  private readonly onExit = async (code: number) => {
    this.restartAttemptCount += 1;
    this.logger.log(LogEventId.Info, 'system', {
      disposition: 'failure',
      message: `barcode monitor: unexpected worker exit with code ${code}`,
    });

    if (this.restartAttemptCount > 3) return;

    await sleep(3000);

    this.worker = this.start();
    this.restartAttemptCount = 0;
  };

  private readonly onMessage = (payload: unknown) => {
    if (!isWorkerMessage(payload)) {
      this.logger.log(LogEventId.BackgroundTaskStatus, 'system', {
        disposition: 'failure',
        message: `barcode monitor: ignoring unexpected message from worker`,
        payload: util.inspect(payload),
      });
      return;
    }

    switch (payload.type) {
      case 'status':
        this.isConnected = payload.connected;
        break;
      case 'scan':
        this.emit('scan', payload.data);
        break;
      default:
        throwIllegalValue(payload, 'type');
    }
  };

  private readonly onMessageError = (error: Error) => {
    this.logger.log(LogEventId.BackgroundTaskStatus, 'system', {
      disposition: 'failure',
      message: `barcode monitor: error serializing worker message`,
      error: util.inspect(error),
    });
  };

  private readonly onStart = () =>
    this.logger.log(LogEventId.BackgroundTaskStatus, 'system', {
      disposition: 'success',
      message: `barcode monitor: worker started`,
    });

  start(): Worker {
    return new Worker(`${import.meta.dirname}/monitor.ts`)
      .on('error', this.onError)
      .on('exit', this.onExit)
      .on('message', this.onMessage)
      .on('messageerror', this.onMessageError)
      .on('online', this.onStart);
  }

  async shutDown(): Promise<number> {
    this.worker.removeAllListeners();
    // Send shutdown message to worker to close HID connection gracefully
    this.worker.postMessage('shutdown');
    // Give the worker a moment to clean up before terminating
    await sleep(100);
    return (await this.worker.terminate()) ?? 0;
  }

  getConnectionStatus(): boolean {
    return this.isConnected;
  }
}

function isWorkerMessage(payload: unknown): payload is WorkerMessage {
  return (
    !!payload &&
    typeof payload === 'object' &&
    'type' in payload &&
    ((payload.type === 'status' &&
      'connected' in payload &&
      typeof payload.connected === 'boolean') ||
      (payload.type === 'scan' &&
        'data' in payload &&
        payload.data instanceof Uint8Array))
  );
}
