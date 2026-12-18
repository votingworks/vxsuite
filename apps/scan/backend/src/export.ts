import { LogEventId, type Logger } from '@votingworks/logging';
import type {
  ExportCastVoteRecordsToUsbDriveError,
  SystemSettings,
} from '@votingworks/types';
import {
  assert,
  assertDefined,
  type DeepMutable,
  extractErrorMessage,
  iter,
  type Result,
  throwIllegalValue,
} from '@votingworks/basics';
import {
  exportCastVoteRecordsToUsbDrive as exportCastVoteRecordsToUsbDriveBackend,
  type Sheet,
} from '@votingworks/backend';
import type { UsbDrive } from '@votingworks/usb-drive';
import { encryptAes256Batch } from '@votingworks/auth';
import type { Workspace } from './util/workspace.ts';
import type { Store } from './store.ts';

export async function encryptBallotAuditId(
  store: Store,
  systemSettings: SystemSettings,
  sheet: Sheet
): Promise<Sheet> {
  return assertDefined(
    (
      await iter(
        encryptBallotAuditIds(store, systemSettings, [sheet])
      ).toArray()
    )[0]
  );
}

const BALLOT_AUDIT_ID_ENCRYPTION_BATCH_SIZE = 500;

async function encryptSheetBatch(
  key: string,
  batch: Array<DeepMutable<Sheet>>
): Promise<void> {
  const sheetsToEncrypt: Array<{
    sheet: DeepMutable<Sheet>;
    auditId: string;
  }> = [];
  for (const sheet of batch) {
    if (
      sheet.type === 'accepted' &&
      sheet.interpretation[0].type === 'InterpretedHmpbPage'
    ) {
      const ballotAuditIdFromMetadata =
        sheet.interpretation[0].metadata.ballotAuditId;
      assert(
        ballotAuditIdFromMetadata !== undefined,
        'Ballot is missing audit ID'
      );
      sheetsToEncrypt.push({ sheet, auditId: ballotAuditIdFromMetadata });
    }
  }

  const encryptedAuditIds = await encryptAes256Batch(
    key,
    sheetsToEncrypt.map(({ auditId }) => auditId)
  );
  for (const [i, { sheet }] of sheetsToEncrypt.entries()) {
    sheet.ballotAuditId = encryptedAuditIds[i];
  }
}

export async function* encryptBallotAuditIds(
  store: Store,
  systemSettings: SystemSettings,
  sheets: Iterable<Sheet>,
  batchSize = BALLOT_AUDIT_ID_ENCRYPTION_BATCH_SIZE
): AsyncIterable<Sheet> {
  if (!systemSettings.precinctScanEnableBallotAuditIds) {
    yield* sheets;
    return;
  }

  const key = store.getBallotAuditIdSecretKey();
  let batch: Array<DeepMutable<Sheet>> = [];
  for (const sheet of sheets as Iterable<DeepMutable<Sheet>>) {
    batch.push(sheet);
    if (batch.length >= batchSize) {
      await encryptSheetBatch(key, batch);
      yield* batch;
      batch = [];
    }
  }

  if (batch.length > 0) {
    await encryptSheetBatch(key, batch);
    yield* batch;
  }
}

export type ExportCastVoteRecordsToUsbDriveResult = Result<
  void,
  ExportCastVoteRecordsToUsbDriveError
>;

export async function exportCastVoteRecordsToUsbDrive({
  mode,
  workspace,
  usbDrive,
  logger,
}: {
  mode: 'full_export' | 'polls_closing' | 'recovery_export';
  workspace: Workspace;
  usbDrive: UsbDrive;
  logger: Logger;
}): Promise<ExportCastVoteRecordsToUsbDriveResult> {
  const { store, continuousExportMutex } = workspace;
  const systemSettings = assertDefined(store.getSystemSettings());

  await logger.logAsCurrentRole(LogEventId.ExportCastVoteRecordsInit, {
    message:
      mode === 'polls_closing'
        ? 'Marking cast vote record export as complete on polls close...'
        : mode === 'recovery_export'
          ? 'Exporting cast vote records that failed to sync...'
          : 'Exporting cast vote records...',
  });

  // Use the continuous export mutex to ensure that any pending continuous export
  // operations finish first
  let exportResult: Result<void, ExportCastVoteRecordsToUsbDriveError>;
  switch (mode) {
    case 'full_export': {
      const sheets = encryptBallotAuditIds(
        store,
        systemSettings,
        store.forEachSheet()
      );
      exportResult = await continuousExportMutex.withLock(() =>
        exportCastVoteRecordsToUsbDriveBackend(store, usbDrive, sheets, {
          scannerType: 'precinct',
          isFullExport: true,
        })
      );
      break;
    }
    case 'polls_closing': {
      exportResult = await continuousExportMutex.withLock(() =>
        exportCastVoteRecordsToUsbDriveBackend(store, usbDrive, [], {
          scannerType: 'precinct',
          arePollsClosing: true,
        })
      );
      break;
    }
    case 'recovery_export': {
      exportResult = await continuousExportMutex.withLock(async () => {
        try {
          const sheets = encryptBallotAuditIds(
            store,
            systemSettings,
            store.forEachSheetPendingContinuousExport()
          );
          const recoveryExportResult =
            await exportCastVoteRecordsToUsbDriveBackend(
              store,
              usbDrive,
              sheets,
              { scannerType: 'precinct', isRecoveryExport: true }
            );
          if (recoveryExportResult.isErr()) {
            throw new Error(JSON.stringify(recoveryExportResult.err()));
          }
          return recoveryExportResult;
        } catch (error) {
          // Automatically fall back to a full export if the recovery export fails for any
          // reason. We have to use a try-catch and can't just check for an error Result
          // because certain errors, e.g., errors involving corrupted USB drive file systems,
          // surface as unexpected errors.
          await logger.logAsCurrentRole(LogEventId.ExportCastVoteRecordsInit, {
            message: 'Falling back to full export...',
            errorDetails: extractErrorMessage(error),
          });
          const sheets = encryptBallotAuditIds(
            store,
            systemSettings,
            store.forEachSheet()
          );
          const fullExportResult = await exportCastVoteRecordsToUsbDriveBackend(
            store,
            usbDrive,
            sheets,
            { scannerType: 'precinct', isFullExport: true }
          );
          return fullExportResult;
        }
      });
      break;
    }
    default: {
      throwIllegalValue(mode);
    }
  }

  if (exportResult.isErr()) {
    await logger.logAsCurrentRole(LogEventId.ExportCastVoteRecordsComplete, {
      disposition: 'failure',
      message:
        // @coverage-defer
        mode === 'polls_closing'
          ? 'Error marking cast vote record export as complete on polls close.'
          : 'Error exporting cast vote records.',
      errorDetails: JSON.stringify(exportResult.err()),
    });
  } else {
    await logger.logAsCurrentRole(LogEventId.ExportCastVoteRecordsComplete, {
      disposition: 'success',
      message:
        mode === 'polls_closing'
          ? 'Successfully marked cast vote record export as complete on polls close.'
          : 'Successfully exported cast vote records.',
    });
  }
  return exportResult;
}
