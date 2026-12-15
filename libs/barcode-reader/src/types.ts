/** A decoded barcode, sent from the monitor worker. */
export interface ScanEvent {
  type: 'scan';
  data: Uint8Array;
}

/** The reader's connection status, sent from the monitor worker. */
export interface StatusMessage {
  type: 'status';
  connected: boolean;
}

/** A message from the monitor worker. */
export type WorkerMessage = ScanEvent | StatusMessage;

/** Events emitted by a {@link BarcodeReader}. */
export interface BarcodeReaderEvents {
  scan: [Uint8Array];
  error: [Error];
}

/** A source of barcode scans. */
export interface BarcodeReader {
  getConnectionStatus(): boolean;
  on<K extends keyof BarcodeReaderEvents>(
    event: K,
    listener: (...args: BarcodeReaderEvents[K]) => void
  ): this;
  shutDown(): Promise<number>;
}
