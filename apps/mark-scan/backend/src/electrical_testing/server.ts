import { LogEventId } from '@votingworks/logging';

import { execFile } from '@votingworks/backend';
import { PORT } from '../globals.ts';
import { buildApp } from './app.ts';
import {
  runCardReadAndUsbDriveWriteTask,
  runPrintAndScanTask,
} from './background.ts';
import type { ServerContext } from './context.ts';

export function startElectricalTestingServer(context: ServerContext): void {
  const { logger } = context;

  setTimeout(() => runCardReadAndUsbDriveWriteTask(context));
  setTimeout(() => runPrintAndScanTask(context));

  const app = buildApp(context);

  app.listen(PORT, async () => {
    await execFile('amixer', ['sset', 'Master', `40%`, 'unmute']);
    logger.log(LogEventId.ApplicationStartup, 'system', {
      disposition: 'success',
      message: `VxMarkScan electrical testing backend running at http://localhost:${PORT}`,
    });
  });
}
