import { join } from 'node:path';
import { DEFAULT_DEV_DOCK_DIR } from '@votingworks/dev-dock-backend';
import { ScannerClient } from '@votingworks/deskpro-scanner';
import type { BaseLogger } from '@votingworks/logging';
import {
  BooleanEnvironmentVariableName,
  isFeatureFlagEnabled,
} from '@votingworks/utils';
import type {
  BatchControl,
  BatchScanner,
  ScanOptions,
} from './batch_scanner.ts';
import { DeskProBatchScanner } from './deskpro_batch_scanner.ts';
import { FujitsuScanner, ScannerMode } from './fujitsu_scanner.ts';
import { MockBatchScanner } from './mock_batch_scanner.ts';

export interface CreatedBatchScanner {
  readonly scanner: BatchScanner;
  /** Present only when the mock scanner is in use, for the dev dock to drive. */
  readonly mockBatchScanner?: MockBatchScanner;
}

/** Delegates to the DeskPro while one is attached, and to the Fujitsu otherwise. */
export class AttachedBatchScanner implements BatchScanner {
  private readonly deskPro: BatchScanner;
  private readonly fujitsu: BatchScanner;

  constructor({
    deskPro,
    fujitsu,
  }: {
    deskPro: BatchScanner;
    fujitsu: BatchScanner;
  }) {
    this.deskPro = deskPro;
    this.fujitsu = fujitsu;
  }

  private current(): BatchScanner {
    return this.deskPro.isAttached() ? this.deskPro : this.fujitsu;
  }

  isAttached(): boolean {
    return this.current().isAttached();
  }

  isImprinterDetected(): Promise<boolean> {
    return this.current().isImprinterDetected();
  }

  canEjectDoubleFeeds(): boolean {
    return this.current().canEjectDoubleFeeds();
  }

  startBatch(options?: ScanOptions): BatchControl {
    return this.current().startBatch(options);
  }
}

/** Creates the mock scanner if its feature flag is on, or else one for whichever real scanner is attached. */
export function createBatchScanner({
  logger,
}: {
  logger: BaseLogger;
}): CreatedBatchScanner {
  if (
    isFeatureFlagEnabled(
      BooleanEnvironmentVariableName.USE_MOCK_CENTRAL_SCANNER
    )
  ) {
    const mockBatchScanner = new MockBatchScanner(
      join(DEFAULT_DEV_DOCK_DIR, 'batch-images')
    );
    return { scanner: mockBatchScanner, mockBatchScanner };
  }

  return {
    scanner: new AttachedBatchScanner({
      deskPro: new DeskProBatchScanner({
        createClient: () => new ScannerClient(),
        logger,
      }),
      fujitsu: new FujitsuScanner({ mode: ScannerMode.Gray, logger }),
    }),
  };
}
