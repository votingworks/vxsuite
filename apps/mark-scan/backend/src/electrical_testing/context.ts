import type { Card } from '@votingworks/auth';
import type { CardReaderErrorTracker } from '@votingworks/backend';
import type { TaskController } from '@votingworks/backend/hwta';
import type { Logger } from '@votingworks/logging';
import type { UsbDrive } from '@votingworks/usb-drive';
import type { Workspace } from '../util/workspace.ts';

export interface ServerContext {
  card: Card;
  cardReaderErrorTracker: CardReaderErrorTracker;
  cardTask: TaskController<void, string>;
  paperHandlerTask: TaskController<void, string>;
  usbDriveTask: TaskController<void, string>;
  logger: Logger;
  usbDrive: UsbDrive;
  workspace: Workspace;
}
