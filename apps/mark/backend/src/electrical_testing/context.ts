import type { Card } from '@votingworks/auth';
import type {
  BarcodeReaderErrorTracker,
  CardReaderErrorTracker,
  ExternalPrinterErrorTracker,
} from '@votingworks/backend';
import type { TaskController } from '@votingworks/backend/hwta';
import type { Logger } from '@votingworks/logging';
import type { UsbDrive } from '@votingworks/usb-drive';
import type { Printer } from '@votingworks/printing';
import type * as barcodes from '@votingworks/barcode-reader';
import type { Workspace } from '../util/workspace.ts';
import type { AudioPlayer } from '../audio/player.ts';

export interface ServerContext {
  audioPlayer?: AudioPlayer;
  card: Card;
  barcodeReaderErrorTracker: BarcodeReaderErrorTracker;
  cardReaderErrorTracker: CardReaderErrorTracker;
  externalPrinterErrorTracker: ExternalPrinterErrorTracker;
  cardTask: TaskController<void, string>;
  usbDriveTask: TaskController<void, string>;
  printerTask: TaskController<void, string>;
  logger: Logger;
  usbDrive: UsbDrive;
  workspace: Workspace;
  printer: Printer;
  barcodeClient?: barcodes.BarcodeReader;
}
