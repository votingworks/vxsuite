import { join } from 'node:path';
import { DEFAULT_DEV_DOCK_DIR } from '@votingworks/dev-dock-backend';
import { ScannerClient } from '@votingworks/deskpro-scanner';
import type { BaseLogger } from '@votingworks/logging';
import {
  BooleanEnvironmentVariableName,
  isFeatureFlagEnabled,
} from '@votingworks/utils';
import type { BatchScanner } from './batch_scanner.ts';
import { DeskProBatchScanner } from './deskpro_batch_scanner.ts';
import { FujitsuScanner, ScannerMode } from './fujitsu_scanner.ts';
import { MockBatchScanner } from './mock_batch_scanner.ts';

export interface CreatedBatchScanner {
  readonly scanner: BatchScanner;
  /** Present only when the mock scanner is in use, for the dev dock to drive. */
  readonly mockBatchScanner?: MockBatchScanner;
}

/** Creates the batch scanner selected by the environment's feature flags. */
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

  if (
    isFeatureFlagEnabled(
      BooleanEnvironmentVariableName.USE_DESKPRO_CENTRAL_SCANNER
    )
  ) {
    return {
      scanner: new DeskProBatchScanner({
        createClient: () => new ScannerClient(),
        logger,
      }),
    };
  }

  return { scanner: new FujitsuScanner({ mode: ScannerMode.Gray, logger }) };
}
