import {
  type DippedSmartCardAuthApi,
  generateSignedHashValidationQrCodeValue,
} from '@votingworks/auth';
import { type Result, assert, assertDefined, ok } from '@votingworks/basics';
import {
  createSystemCallApi,
  readSignedElectionPackageFromDirectory,
  exportCastVoteRecordsToUsbDrive,
  type ElectionRecord,
} from '@votingworks/backend';
import {
  type ElectionPackageConfigurationError,
  DEFAULT_SYSTEM_SETTINGS,
  type ElectionDefinition,
  type SystemSettings,
  type ExportCastVoteRecordsToUsbDriveError,
  type DiagnosticRecord,
  type DiagnosticOutcome,
  type Rect,
  mapSheet,
  pollingPlaceFromElection,
  type SheetInterpretation,
  type SheetOf,
  type DippedSmartCardAuth,
} from '@votingworks/types';
import { combinePageInterpretationsForSheet } from '@votingworks/ballot-interpreter';
import { isElectionManagerAuth } from '@votingworks/utils';
import express, { type Application } from 'express';
import * as grout from '@votingworks/grout';
import { LogEventId, type Logger } from '@votingworks/logging';
import type { UsbDrive, UsbDriveStatus } from '@votingworks/usb-drive';
import { readFile } from 'node:fs/promises';
import { loadImageMetadata } from '@votingworks/image-utils';
import type { BatchScannerStateMachine } from './scanner.ts';
import type { Workspace } from './util/workspace.ts';
import type {
  BallotImage,
  DiscardedBatchesSummary,
  DoubleFeedEjectionStatus,
  ImprintingStatus,
  MachineConfig,
  NetworkStatus,
  ScanStatus,
} from './types.ts';
import { isCentralScanNetworkingEnabled } from './networking_config.ts';
import { getMachineConfig } from './machine_config.ts';
import { constructAuthMachineState } from './util/auth.ts';
import { saveReadinessReport } from './readiness_report.ts';
import {
  performScanDiagnostic,
  type ScanDiagnosticOutcome,
} from './diagnostic.ts';
import type { BatchScanner } from './batch_scanner.ts';

export interface AppOptions {
  auth: DippedSmartCardAuthApi;
  allowedExportPatterns?: string[];
  scanner: BatchScanner;
  machine: BatchScannerStateMachine;
  workspace: Workspace;
  logger: Logger;
  usbDrive: UsbDrive;
}

function buildApi({
  auth,
  workspace,
  logger,
  usbDrive,
  scanner,
  machine,
}: Exclude<AppOptions, 'allowedExportPatterns'>) {
  const { store } = workspace;

  async function clearAllBallotData(): Promise<void> {
    assert(machine.status().state === 'idle');
    await logger.logAsCurrentRole(LogEventId.ClearingBallotData, {
      message: `Removing all ballot data...`,
    });
    workspace.resetElectionSession();
    await logger.logAsCurrentRole(LogEventId.ClearedBallotData, {
      disposition: 'success',
      message: 'Successfully cleared all ballot data.',
    });
  }

  async function assertElectionManagerAuth(): Promise<void> {
    const authStatus = await auth.getAuthStatus(
      constructAuthMachineState(workspace)
    );
    assert(
      isElectionManagerAuth(authStatus),
      'Only election managers can change settings'
    );
  }

  return grout.createApi({
    getAuthStatus(): Promise<DippedSmartCardAuth.AuthStatus> {
      return auth.getAuthStatus(constructAuthMachineState(workspace));
    },

    checkPin(input: { pin: string }) {
      return auth.checkPin(constructAuthMachineState(workspace), input);
    },

    logOut() {
      return auth.logOut(constructAuthMachineState(workspace));
    },

    getUsbDriveStatus(): Promise<UsbDriveStatus> {
      return usbDrive.status();
    },

    async ejectUsbDrive(): Promise<void> {
      return usbDrive.eject();
    },

    getMachineConfig(): MachineConfig {
      return getMachineConfig();
    },

    getNetworkStatus(): NetworkStatus {
      return {
        isEnabled: isCentralScanNetworkingEnabled(),
        connection: store.getNetworkConnectionInfo(),
      };
    },

    getTestMode() {
      return store.getTestMode();
    },

    getDiscardedBatches(): DiscardedBatchesSummary | null {
      return workspace.getDiscardedBatches() ?? null;
    },

    async dismissDiscardedBatches(): Promise<void> {
      workspace.clearDiscardedBatches();
      await logger.logAsCurrentRole(LogEventId.IncompleteBatchesDiscarded, {
        message:
          'User dismissed the notice about discarded incomplete batches.',
      });
    },

    async setTestMode(input: { testMode: boolean }) {
      await assertElectionManagerAuth();
      const { testMode } = input;
      await logger.logAsCurrentRole(LogEventId.TogglingTestMode, {
        message: `Toggling to ${testMode ? 'Test' : 'Official'} Ballot Mode...`,
      });
      await clearAllBallotData();
      store.setTestMode(testMode);
      await logger.logAsCurrentRole(LogEventId.ToggledTestMode, {
        disposition: 'success',
        message: `Successfully toggled to ${
          testMode ? 'Test' : 'Official'
        } Ballot Mode`,
      });
    },

    updateSessionExpiry(input: { sessionExpiresAt: Date }) {
      return auth.updateSessionExpiry(
        constructAuthMachineState(workspace),
        input
      );
    },

    async retrySendBatchToAdmin({ batchId }: { batchId: string }) {
      workspace.store.setBatchSendToAdminError(batchId, null);
      await logger.logAsCurrentRole(LogEventId.CentralScanNetworkStatus, {
        message: `User retried sending batch ${batchId} to VxAdmin.`,
        batchId,
      });
    },

    async resendBatchToAdmin({ batchId }: { batchId: string }) {
      workspace.store.setBatchUnsentToAdmin(batchId);
      await logger.logAsCurrentRole(LogEventId.CentralScanNetworkStatus, {
        message: `User requested that batch ${batchId} be sent to VxAdmin again.`,
        batchId,
      });
    },

    async deleteBatch({ batchId }: { batchId: string }) {
      const numberOfBallotsInBatch = workspace.store
        .getBatches()
        .find((batch) => batch.id === batchId)?.count;

      await logger.logAsCurrentRole(LogEventId.DeleteScanBatchInit, {
        message: `User deleting batch id ${batchId}...`,
        numberOfBallotsInBatch,
        batchId,
      });

      try {
        workspace.store.deleteBatch(batchId);
        await logger.logAsCurrentRole(LogEventId.DeleteScanBatchComplete, {
          disposition: 'success',
          message: `User successfully deleted batch id: ${batchId} containing ${numberOfBallotsInBatch} ballots.`,
          numberOfBallotsInBatch,
          batchId,
        });
      } catch (error) {
        // @coverage-defer
        assert(error instanceof Error);
        // @coverage-defer
        await logger.logAsCurrentRole(LogEventId.DeleteScanBatchComplete, {
          disposition: 'failure',
          message: `Error deleting batch id: ${batchId}.`,
          error: error.message,
          result: 'Batch not deleted.',
        });
        // @coverage-defer
        throw error;
      }
    },

    async configureFromElectionPackageOnUsbDrive(): Promise<
      Result<ElectionDefinition, ElectionPackageConfigurationError>
    > {
      const authStatus = await auth.getAuthStatus(
        constructAuthMachineState(workspace)
      );

      const usbDriveStatus = await usbDrive.status();
      assert(usbDriveStatus.status === 'mounted', 'No USB drive mounted');

      const electionPackageResult =
        await readSignedElectionPackageFromDirectory(
          authStatus,
          usbDriveStatus.mountpoint,
          logger
        );

      if (electionPackageResult.isErr()) {
        await logger.logAsCurrentRole(LogEventId.ElectionConfigured, {
          message: `Error configuring machine.`,
          disposition: 'failure',
          errorDetails: JSON.stringify(electionPackageResult.err()),
        });
        return electionPackageResult;
      }
      assert(isElectionManagerAuth(authStatus));

      const { electionPackage, electionPackageHash, filePath } =
        electionPackageResult.ok();

      const { electionDefinition, systemSettings } = electionPackage;
      const { election } = electionDefinition;
      assert(systemSettings);

      await store.getElectionPackageStore().importElectionPackage({
        electionPackage,
        electionPackageHash,
        filePath,
        jurisdiction: authStatus.user.jurisdiction,
        logger,
      });

      store.withTransaction(() => {
        store.startElectionSession();

        const absenteePollingPlaces = assertDefined(
          election.pollingPlaces
        ).filter((pollingPlace) => pollingPlace.type === 'absentee');

        if (absenteePollingPlaces.length === 1) {
          // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
          store.setPollingPlaceId(absenteePollingPlaces[0]!.id);
        }
      });

      await logger.logAsCurrentRole(LogEventId.ElectionConfigured, {
        message: `Machine configured for election with hash: ${electionDefinition.ballotHash}`,
        disposition: 'success',
        ballotHash: electionDefinition.ballotHash,
      });

      return ok(electionDefinition);
    },

    // @coverage-defer
    getSystemSettings(): SystemSettings {
      return workspace.store.getSystemSettings() ?? DEFAULT_SYSTEM_SETTINGS;
    },

    getElectionRecord(): ElectionRecord | null {
      return store.getElectionRecord() || null;
    },

    getPollingPlaceId(): string | null {
      return store.getPollingPlaceId() ?? null;
    },

    async setPollingPlaceId(input: { id: string }): Promise<void> {
      await assertElectionManagerAuth();
      const electionRecord = assertDefined(
        store.getElectionRecord(),
        'Cannot set polling place without an election.'
      );
      assert(
        store.getBatches().length === 0,
        'Attempt to change polling place after scanning has begun'
      );
      const { name } = pollingPlaceFromElection(
        electionRecord.electionDefinition.election,
        input.id
      );
      store.setPollingPlaceId(input.id);
      void logger.logAsCurrentRole(LogEventId.PollingPlaceChanged, {
        disposition: 'success',
        message: `User set the polling place for the machine to ${name}`,
      });
    },

    async getImprintingStatus(): Promise<ImprintingStatus> {
      return {
        isImprinterDetected: await scanner.isImprinterDetected(),
        isImprintingEnabled: store.getIsImprintingEnabled(),
      };
    },

    async setIsImprintingEnabled(input: {
      isImprintingEnabled: boolean;
    }): Promise<void> {
      await assertElectionManagerAuth();
      assert(
        machine.status().state === 'idle',
        'Attempting to change imprinting while a batch is in progress'
      );
      store.setIsImprintingEnabled(input.isImprintingEnabled);
      void logger.logAsCurrentRole(LogEventId.ImprintingToggled, {
        disposition: 'success',
        message: input.isImprintingEnabled
          ? 'User enabled imprinting.'
          : 'User disabled imprinting.',
      });
    },

    getDoubleFeedEjectionStatus(): DoubleFeedEjectionStatus {
      return {
        isSupported: scanner.canEjectDoubleFeeds(),
        isEnabled: store.getIsDoubleFeedEjectionEnabled(),
      };
    },

    async setIsDoubleFeedEjectionEnabled(input: {
      isEnabled: boolean;
    }): Promise<void> {
      await assertElectionManagerAuth();
      assert(
        machine.status().state === 'idle',
        'Attempting to change double feed ejection while a batch is in progress'
      );
      store.setIsDoubleFeedEjectionEnabled(input.isEnabled);
      void logger.logAsCurrentRole(LogEventId.DoubleFeedEjectionToggled, {
        disposition: 'success',
        message: input.isEnabled
          ? 'User enabled sending double-fed sheets to the rear output tray.'
          : 'User disabled sending double-fed sheets to the rear output tray.',
      });
    },

    async getStatus(): Promise<ScanStatus> {
      const lifetimeSheetsCounted = await workspace.lifetimeSheetCounter.get();
      return {
        ...machine.status(),
        isScannerAttached: scanner.isAttached(),
        batches: store.getBatches(),
        canUnconfigure: store.getCanUnconfigure(),
        lifetimeSheetsCounted,
      };
    },

    async scanBatch(): Promise<void> {
      await machine.startBatch();
      workspace.clearDiscardedBatches();
    },

    async pauseBatch(): Promise<void> {
      await machine.pauseBatch();
    },

    async resumeBatch(): Promise<void> {
      await machine.resumeBatch();
    },

    async saveBatch(): Promise<void> {
      await machine.saveBatch();
    },

    async discardBatch(): Promise<void> {
      await machine.discardBatch();
    },

    async getSheetForReview(input: { sheetId: string }): Promise<{
      sheetInterpretation: SheetInterpretation;
      images: SheetOf<BallotImage>;
      ballotAuditId?: string;
    }> {
      const { election } = assertDefined(
        store.getElectionRecord()
      ).electionDefinition;
      const pageInterpretations = store.getSheetInterpretation(input.sheetId);
      const sheetInterpretation = combinePageInterpretationsForSheet(
        pageInterpretations,
        election
      );

      const images = await mapSheet(
        pageInterpretations,
        async (interpretation, side): Promise<BallotImage> => {
          const imagePath = assertDefined(
            store.getBallotImagePath(input.sheetId, side)
          );
          const imageBuffer = await readFile(imagePath);
          const metadata = (
            await loadImageMetadata(imageBuffer)
          ).unsafeUnwrap();
          const { type, width, height } = metadata;
          const imageUrl = `data:${type};base64,${imageBuffer.toString(
            'base64'
          )}`;
          const ballotBounds: Rect = { x: 0, y: 0, width, height };
          return {
            imageUrl,
            ballotBounds,
            layout:
              interpretation.type === 'InterpretedHmpbPage'
                ? interpretation.layout
                : undefined,
          };
        }
      );

      return {
        sheetInterpretation,
        images,
        ballotAuditId: store.getBallotAuditId(input.sheetId),
      };
    },

    async acceptSheet(): Promise<void> {
      await machine.acceptSheet();
    },

    async rejectSheet(): Promise<void> {
      await machine.rejectSheet();
    },

    async unconfigure(
      input: {
        ignoreBackupRequirement?: boolean;
      } = {}
    ): Promise<void> {
      // frontend should only allow this call if the machine can be unconfigured
      assert(store.getCanUnconfigure() || input.ignoreBackupRequirement);

      await clearAllBallotData();
      workspace.unconfigure();
      await logger.logAsCurrentRole(LogEventId.ElectionUnconfigured, {
        disposition: 'success',
        message:
          'User successfully unconfigured the machine to remove the current election and all current ballot data.',
      });
    },

    async clearBallotData(): Promise<void> {
      // frontend should only allow this call if the machine can be unconfigured
      assert(store.getCanUnconfigure());

      await clearAllBallotData();
    },

    async exportCastVoteRecordsToUsbDrive(): Promise<
      Result<void, ExportCastVoteRecordsToUsbDriveError>
    > {
      await logger.logAsCurrentRole(LogEventId.ExportCastVoteRecordsInit, {
        message: 'Exporting all accepted and rejected cast vote records...',
      });
      const cvrRevision = store.getCvrRevision();
      const exportResult = await exportCastVoteRecordsToUsbDrive(
        store,
        usbDrive,
        store.forEachSheet(),
        { scannerType: 'central' }
      );
      if (exportResult.isErr()) {
        await logger.logAsCurrentRole(
          LogEventId.ExportCastVoteRecordsComplete,
          {
            disposition: 'failure',
            message: `Error exporting all accepted and rejected cast vote records.`,
            errorDetails: JSON.stringify(exportResult.err()),
          }
        );
      } else {
        store.setScannerBackedUp(cvrRevision);
        await logger.logAsCurrentRole(
          LogEventId.ExportCastVoteRecordsComplete,
          {
            disposition: 'success',
            message: `Successfully exported all accepted and rejected cast vote records.`,
          }
        );
      }
      return exportResult;
    },

    saveReadinessReport() {
      return saveReadinessReport({
        workspace,
        isScannerAttached: scanner.isAttached(),
        usbDrive,
        logger,
      });
    },

    async performScanDiagnostic(): Promise<ScanDiagnosticOutcome> {
      return await performScanDiagnostic(scanner, store, logger);
    },

    getMostRecentScannerDiagnostic(): DiagnosticRecord | null {
      // @coverage-defer
      return store.getMostRecentDiagnosticRecord('blank-sheet-scan') ?? null;
    },

    getMostRecentUpsDiagnostic(): DiagnosticRecord | null {
      return (
        store.getMostRecentDiagnosticRecord('uninterruptible-power-supply') ??
        // @coverage-defer
        null
      );
    },

    async logUpsDiagnosticOutcome(input: {
      outcome: DiagnosticOutcome;
    }): Promise<void> {
      const { outcome } = input;
      let message =
        'The user indicated the UPS is not connected or not fully charged.';
      let disposition = 'failure';

      if (outcome === 'pass') {
        message = 'The user confirmed the UPS is connected and fully charged.';
        disposition = 'success';
      }

      const record: DiagnosticRecord = {
        type: 'uninterruptible-power-supply',
        outcome,
        message,
        timestamp: new Date().valueOf(),
      };
      store.addDiagnosticRecord(record);

      await logger.logAsCurrentRole(LogEventId.DiagnosticComplete, {
        disposition,
        message,
      });
    },

    // @coverage-exclude
    async generateSignedHashValidationQrCodeValue() {
      const { codeVersion } = getMachineConfig();
      const electionRecord = store.getElectionRecord();
      await logger.logAsCurrentRole(LogEventId.SignedHashValidationInit);
      const qrCodeValue = await generateSignedHashValidationQrCodeValue({
        electionRecord,
        softwareVersion: codeVersion,
      });
      await logger.logAsCurrentRole(LogEventId.SignedHashValidationComplete, {
        disposition: 'success',
      });
      return qrCodeValue;
    },

    ...createSystemCallApi({
      usbDrive,
      logger,
      machineId: getMachineConfig().machineId,
      codeVersion: getMachineConfig().codeVersion,
      workspacePath: workspace.path,
      getAuthStatus: /* @coverage-exclude */ () =>
        auth.getAuthStatus(constructAuthMachineState(workspace)),
    }),
  });
}

/**
 * A type to be used by the frontend to create a Grout API client
 */
export type Api = ReturnType<typeof buildApi>;

/**
 * Builds an express application, using `workspace` and `machine` to do the
 * heavy lifting.
 */
export function buildCentralScannerApp({
  auth,
  scanner,
  machine,
  workspace,
  logger,
  usbDrive,
}: AppOptions): Application {
  const app: Application = express();
  const api = buildApi({
    auth,
    workspace,
    logger,
    usbDrive,
    scanner,
    machine,
  });
  app.use('/api', grout.buildRouter(api, express));

  return app;
}
