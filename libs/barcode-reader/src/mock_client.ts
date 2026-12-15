import { EventEmitter } from 'node:events';
import type { BarcodeReader } from './types.ts';

/** A {@link BarcodeReader} driven by tests and dev tools. */
export class MockBarcodeClient
  extends EventEmitter<{
    error: [Error];
    scan: [Uint8Array];
  }>
  implements BarcodeReader
{
  private connected = true; // default to connected in dev

  setConnected(connected: boolean): void {
    this.connected = connected;
  }

  getConnectionStatus(): boolean {
    return this.connected;
  }

  emitScan(data: Uint8Array): void {
    this.emit('scan', data);
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async shutDown(): Promise<number> {
    return 0;
  }
}
