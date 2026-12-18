import { LogEventId, Logger } from '@votingworks/logging';
import {
  Admin,
  ElectionPackageFileName,
  LATEST_METADATA,
  type ElectionRegisteredVoterCountsByParty,
  CastVoteRecordExportFileName,
  type ContestId,
  DEFAULT_SYSTEM_SETTINGS,
  type DiagnosticRecord,
  type Id,
  type PollingPlace,
  type PrinterStatus,
  type SystemSettings,
  type Tabulation,
  convertElectionResultsReportingReportToVxManualResults,
  getContests,
  getRedactBelowBallotCount,
  isCombinedBallotPrimary,
  type DippedSmartCardAuth,
  type CandidateOrderings,
  PrecinctRegisteredVoterCountByPartyEntrySchema,
  unsafeParse,
} from '@votingworks/types';
import {
  assert,
  assertDefined,
  deferred,
  type Err,
  err,
  ok,
  type Optional,
  type Result,
  timeout,
} from '@votingworks/basics';
import express, { type Application } from 'express';
import {
  type DippedSmartCardAuthApi,
  generateSignedHashValidationQrCodeValue,
  prepareSignatureFile,
} from '@votingworks/auth';
import * as grout from '@votingworks/grout';
import type { Printer } from '@votingworks/printing';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path, { join } from 'node:path';
import {
  BooleanEnvironmentVariableName,
  isFeatureFlagEnabled,
  CONFIGURATION_PACKAGE_FOLDER,
  generateElectionBasedSubfolderName,
  generateFilenameForConfigurationPackage,
  getBallotCount,
  getBallotStyleGroup,
  groupMapToGroupList,
  isSystemAdministratorAuth,
  type FileNotOnUsbDriveError,
} from '@votingworks/utils';
import {
  type ElectionPackageError,
  type ExportDataError,
  createSystemCallApi,
  reboot,
} from '@votingworks/backend';
import {
  type FileSystemEntry,
  FileSystemEntryType,
  listDirectory,
  type ListDirectoryError,
  readElection,
} from '@votingworks/fs';
import {
  type MultiUsbDrive,
  type UsbDrive,
  type UsbDriveStatus,
  createUsbDriveAdapter,
  findDriveByPurpose,
} from '@votingworks/usb-drive';
import ZipStream from 'zip-stream';
import {
  hasOnlyElectionParties,
  isBallotsZipFileName,
  type PrecinctRegisteredVoterCounts,
  registeredVoterCountsMatchPrecinct,
  type RegisteredVoterCountsUpdateError,
} from '@votingworks/election-definition-backend';
import { AvahiService } from '@votingworks/networking';
import type {
  CastVoteRecordFileRecord,
  CvrFileImportInfo,
  CvrFileMode,
  ElectionRecord,
  ExportDataResult,
  ImportCastVoteRecordsError,
  ManualResultsIdentifier,
  ManualResultsRecord,
  ScannerBatch,
  QualifiedWriteInCandidateRecord,
  WriteInCandidateRecord,
  ImportElectionResultsReportingError,
  ManualResultsMetadata,
  AdjudicatedCvr,
  AdjudicationError,
  AppMode,
  MachineMode,
  MachineRecord,
  BallotAdjudicationQueueMetadata,
  BallotAdjudicationData,
  BallotImages,
} from './types.ts';
import { setRestoreState, type Workspace } from './util/workspace.ts';
import {
  getMachineState,
  isElectionDefinitionEnabled,
} from './election_definition/state.ts';
import { buildElectionDefinitionApi } from './election_definition/api.ts';
import { configureFromElectionPackageFile } from './configure_from_election_package.ts';
import { isElectionPackageBuildRunning } from './election_definition/election_package.ts';
import { importConfiguredElection } from './election_definition/election_import.ts';
import { getMachineConfig } from './machine_config.ts';
import { isMultiStationAdjudicationEnabled } from './multi_station_config.ts';
import type { MachineModeController } from './machine_mode.ts';
import { getBallotImages } from './util/adjudication.ts';
import {
  transformWriteInsAndSetManualResults,
  getManualResultsProgress,
} from './util/manual_results.ts';
import { addFileToZipStream } from './util/zip.ts';

import { generateTallyReportCsv } from './exports/csv_tally_report.ts';
import { rootDebug } from './util/debug.ts';
import { buildExporter } from './util/exporter.ts';
import {
  getCastVoteRecordsPath,
  importCastVoteRecords,
  type ListCastVoteRecordExportsInDirectory,
  listCastVoteRecordExportsInDirectory,
} from './cast_vote_records.ts';
import { generateBallotCountReportCsv } from './exports/csv_ballot_count_report.ts';
import { adjudicateCvr } from './adjudication.ts';
import {
  convertFrontendFilter,
  getCardCounts,
  getElectionWriteInSummary,
  getTallyReportResults,
} from './reports/report_data.ts';
import { buildElectionResultsReport } from './util/cdf_results.ts';
import { tabulateElectionResults } from './tabulation/full_results.ts';
import {
  generateAdminLiveResultsReportingUrls,
  getLiveReportsPollingPlaces,
} from './live_results_reporting.ts';
import { USB_DRIVE_CHANGE_LONG_POLL_TIMEOUT_MS } from './globals.ts';
import {
  exportWriteInAdjudicationReportPdf,
  generateWriteInAdjudicationReportPreview,
  printWriteInAdjudicationReport,
  type WriteInAdjudicationReportPreview,
} from './reports/write_in_adjudication_report.ts';
import {
  exportWriteInImageReportPdf,
  generateWriteInImageReportPreview,
  printWriteInImageReport,
  type WriteInImageReportPreview,
} from './reports/write_in_image_report.ts';
import {
  exportVoterTurnoutReportPdf,
  generateVoterTurnoutReportPreview,
  getVoterTurnoutCardCounts,
  printVoterTurnoutReport,
  type VoterTurnoutReportPreview,
} from './reports/voter_turnout_report.ts';
import {
  type BallotCountReportPreview,
  type BallotCountReportSpec,
  exportBallotCountReportPdf,
  generateBallotCountReportPreview,
  printBallotCountReport,
} from './reports/ballot_count_report.ts';
import {
  type TallyReportSpec,
  type TallyReportPreview,
  generateTallyReportPreview,
  printTallyReport,
  exportTallyReportPdf,
} from './reports/tally_report.ts';
import { printTestPage } from './reports/test_print.ts';
import { saveReadinessReport } from './reports/readiness.ts';
import { constructAuthMachineState, getUserRole } from './util/auth.ts';
import { parseElectionResultsReportingFile } from './tabulation/election_results_reporting.ts';
import { generateReportsDirectoryPath } from './util/filenames.ts';
import { isImportableFilePath } from './util/usb_drive_files.ts';
import { getHostServiceName } from './networking.ts';
import {
  startBackup,
  type BackupController,
  type BackupStatus,
} from './backup/create/index.ts';
import { BackupRoot, type ListBackupsError } from './backup/backup_root.ts';
import type { BackupDetails } from './backup/backup_manifest.ts';
import type { ReadManifestError } from './backup/backup_manifest_file.ts';
import type { BackupOpenError } from './backup/backup.ts';

const debug = rootDebug.extend('app');

function loadCurrentElectionIdOrThrow(workspace: Workspace) {
  return assertDefined(
    workspace.store.getCurrentElectionId(),
    'machine not configured'
  );
}

function getCurrentElectionRecord(
  workspace: Workspace
): Optional<ElectionRecord> {
  const electionId = workspace.store.getCurrentElectionId();
  // @coverage-exclude
  if (!electionId) {
    return undefined;
  }
  const electionRecord = workspace.store.getElection(electionId);
  assert(electionRecord);
  return electionRecord;
}

function buildApi({
  auth,
  workspace,
  machineMode,
  logger,
  multiUsbDrive,
  usbDriveAdapter,
  printer,
}: {
  auth: DippedSmartCardAuthApi;
  workspace: Workspace;
  machineMode: MachineModeController;
  logger: Logger;
  multiUsbDrive: MultiUsbDrive;
  usbDriveAdapter: UsbDrive;
  printer: Printer;
}) {
  const { store } = workspace;

  const backupDriveAdapter = createUsbDriveAdapter(multiUsbDrive, (drives) =>
    findDriveByPurpose(drives, 'backup')
  );
  let currentBackup: BackupController | undefined;

  // Backs the `waitForUsbDriveChange` long-poll. `usbDriveChangeSeq` is a
  // monotonic counter bumped on every change; `nextUsbDriveChange` resolves to
  // wake any parked long-polls. The counter makes the long-poll level-triggered
  // rather than edge-triggered: a client passes the last sequence it saw, so a
  // change that fires between two long-polls is reported on the next one
  // instead of being lost.
  let usbDriveChangeSeq = 0;
  let nextUsbDriveChange = deferred<void>();
  multiUsbDrive.addListener(() => {
    usbDriveChangeSeq += 1;
    nextUsbDriveChange.resolve();
    nextUsbDriveChange = deferred<void>();
  });

  return grout.createApi({
    getMachineConfig,

    getAppMode(): AppMode {
      return workspace.store.getAppMode();
    },

    async setMachineMode(input: { mode: MachineMode }): Promise<void> {
      assert(
        store.getCurrentElectionId() === undefined,
        'Cannot change machine mode while an election is configured.'
      );

      // Set the value and re-read it so the value is normalized before we take
      // action based on its value.
      machineMode.set(input.mode);
      const newMachineMode = machineMode.get();

      if (newMachineMode === 'client') {
        const { machineId } = getMachineConfig();
        AvahiService.stopAdvertisedService(getHostServiceName(machineId));
      }

      await logger.logAsCurrentRole(LogEventId.AdminMachineModeChanged, {
        message: `Machine mode changed to ${newMachineMode}.`,
        disposition: 'success',
        newMode: newMachineMode,
      });
    },

    async rebootInRestoreMode(): Promise<void> {
      assert(
        isFeatureFlagEnabled(
          BooleanEnvironmentVariableName.ENABLE_ADMIN_BACKUP_RESTORE
        ),
        'Backup and restore are not enabled.'
      );
      assert(
        store.getCurrentElectionId() === undefined,
        'Cannot restore while an election is configured.'
      );
      assert(
        !isElectionDefinitionEnabled() ||
          store.electionDefinition.getElectionInfo() === undefined,
        'Cannot restore while an election definition is in progress.'
      );
      assert(machineMode.get() === 'host', 'Only a host can be restored.');

      setRestoreState(workspace.path, 'scheduled');
      await logger.logAsCurrentRole(LogEventId.AdminRestoreModeScheduled, {
        message: 'Machine will start in restore mode on its next boot.',
        disposition: 'success',
      });
      await reboot(logger);
    },

    getNetworkStatus(): {
      isOnline: boolean;
      connectedClients: MachineRecord[];
      connectedScanners: MachineRecord[];
      multipleHostsDetected: boolean;
    } {
      const { machineId } = getMachineConfig();
      const machines = store.getMachines();
      const hostRecord = machines.find(
        (m) => m.machineRole === 'admin-host' && m.machineId === machineId
      );
      return {
        isOnline:
          hostRecord !== undefined &&
          hostRecord.status !== Admin.ClientMachineStatus.Offline,
        connectedClients: machines.filter(
          (m) => m.machineRole === 'admin-client'
        ),
        connectedScanners: machines.filter((m) => m.machineRole === 'scanner'),
        multipleHostsDetected: store.getMultipleHostsDetected(machineId),
      };
    },

    /**
     * Counts of CVRs and batches imported from each scanner for the current
     * election.
     */
    getScannerImportCounts(): Record<
      string,
      { cvrCount: number; batchCount: number }
    > {
      const electionId = store.getCurrentElectionId();
      return electionId ? store.getScannerImportCounts(electionId) : {};
    },

    /**
     * A counter that increments whenever cast vote records change (bumped by
     * database triggers on import and delete). Cheap to poll; lets the
     * frontend refresh CVR-derived data when network imports land.
     */
    getCastVoteRecordsDataVersion(): number {
      const electionId = store.getCurrentElectionId();
      return electionId ? store.getCastVoteRecordsDataVersion(electionId) : 0;
    },

    getIsClientAdjudicationEnabled(): boolean {
      return store.getIsClientAdjudicationEnabled();
    },

    isMultiStationAdjudicationEnabled(): boolean {
      return isMultiStationAdjudicationEnabled();
    },

    async setIsClientAdjudicationEnabled(input: {
      enabled: boolean;
    }): Promise<void> {
      store.setIsClientAdjudicationEnabled(input.enabled);
      await logger.logAsCurrentRole(LogEventId.AdminClientAdjudicationToggled, {
        message: `Client adjudication ${
          input.enabled ? 'enabled' : 'disabled'
        }.`,
        disposition: 'success',
        enabled: input.enabled,
      });
    },

    getAuthStatus(): Promise<DippedSmartCardAuth.AuthStatus> {
      return auth.getAuthStatus(constructAuthMachineState(workspace.store));
    },

    checkPin(input: { pin: string }) {
      return auth.checkPin(constructAuthMachineState(workspace.store), input);
    },

    logOut() {
      return auth.logOut(constructAuthMachineState(workspace.store));
    },

    updateSessionExpiry(input: { sessionExpiresAt: Date }) {
      return auth.updateSessionExpiry(
        constructAuthMachineState(workspace.store),
        input
      );
    },

    programCard(input: {
      userRole: 'system_administrator' | 'election_manager' | 'poll_worker';
    }) {
      return auth.programCard(constructAuthMachineState(workspace.store), {
        userRole: input.userRole,
      });
    },

    unprogramCard() {
      return auth.unprogramCard(constructAuthMachineState(workspace.store));
    },

    getPrinterStatus(): Promise<PrinterStatus> {
      return printer.status();
    },

    // @coverage-exclude
    async generateSignedHashValidationQrCodeValue() {
      const { codeVersion } = getMachineConfig();
      const electionRecord = getCurrentElectionRecord(workspace);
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

    getUsbDriveStatus(): Promise<UsbDriveStatus> {
      return usbDriveAdapter.status();
    },

    /**
     * Long-polls for a USB drive change. The caller passes the last change
     * sequence it observed; this resolves with the current sequence once it is
     * ahead of `lastSeq` (i.e. a change has happened), or after
     * {@link USB_DRIVE_CHANGE_LONG_POLL_TIMEOUT_MS} with the sequence
     * unchanged. Comparing sequences lets the caller
     * detect a change that occurred between polls, so none are missed.
     */
    async waitForUsbDriveChange({
      lastSeq,
    }: {
      lastSeq: number;
    }): Promise<number> {
      if (usbDriveChangeSeq > lastSeq) {
        return usbDriveChangeSeq;
      }
      // Bound the wait so the held-open connection is recycled rather than
      // lingering indefinitely; on timeout the sequence is unchanged and the
      // caller simply polls again.
      await timeout(
        USB_DRIVE_CHANGE_LONG_POLL_TIMEOUT_MS,
        nextUsbDriveChange.promise
      );
      return usbDriveChangeSeq;
    },

    async ejectUsbDrive(): Promise<void> {
      return await usbDriveAdapter.eject();
    },

    async formatUsbDrive(): Promise<Result<void, Error>> {
      const authStatus = await auth.getAuthStatus(
        constructAuthMachineState(workspace.store)
      );
      if (!isSystemAdministratorAuth(authStatus)) {
        return err(
          new Error('Formatting USB drive requires system administrator auth.')
        );
      }

      try {
        await usbDriveAdapter.format('exfat');
        return ok();
      } catch (error) {
        return err(error as Error);
      }
    },

    /** Size in bytes of the current election's package file. */
    async getElectionPackageSize(): Promise<number> {
      const electionRecord = getCurrentElectionRecord(workspace);
      assert(electionRecord);
      const electionPackageFilePath = assertDefined(
        workspace.store.getElectionPackageFilePath(electionRecord.id)
      );
      return (await stat(electionPackageFilePath)).size;
    },

    async saveElectionPackageToUsb(): Promise<Result<void, ExportDataError>> {
      await logger.logAsCurrentRole(LogEventId.SaveConfigurationPackageInit);
      const exporter = buildExporter(usbDriveAdapter);

      const electionRecord = getCurrentElectionRecord(workspace);
      assert(electionRecord);
      const { electionDefinition, id: electionId } = electionRecord;
      const { election, ballotHash } = electionDefinition;

      const electionPackageFilePathOnDisk = assertDefined(
        workspace.store.getElectionPackageFilePath(electionId)
      );
      const exportedElectionPackageFileName =
        generateFilenameForConfigurationPackage(new Date());

      const usbDriveElectionPackageDirectoryRelativePath = join(
        generateElectionBasedSubfolderName(election, ballotHash),
        CONFIGURATION_PACKAGE_FOLDER
      );
      const exportElectionPackageResult = await exporter.exportDataToUsbDrive(
        usbDriveElectionPackageDirectoryRelativePath,
        exportedElectionPackageFileName,
        createReadStream(electionPackageFilePathOnDisk),
        { size: (await stat(electionPackageFilePathOnDisk)).size }
      );
      if (exportElectionPackageResult.isErr()) {
        return exportElectionPackageResult;
      }

      const signatureFile = await prepareSignatureFile({
        type: 'election_package',
        // For protection against compromised/faulty USBs, we sign data as it exists on the
        // machine, not the USB, as a compromised/faulty USB could claim to have written the data
        // that we asked it to but actually have written something else.
        filePath: electionPackageFilePathOnDisk,
        exportFileName: exportedElectionPackageFileName,
      });
      const exportSignatureFileResult = await exporter.exportDataToUsbDrive(
        usbDriveElectionPackageDirectoryRelativePath,
        signatureFile.fileName,
        signatureFile.fileContents
      );
      /* @coverage-exclude: Tricky to make this second export err but the first export succeed
        without significant mocking */
      if (exportSignatureFileResult.isErr()) {
        return exportSignatureFileResult;
      }

      await logger.logAsCurrentRole(
        LogEventId.SaveConfigurationPackageComplete,
        {
          disposition: 'success',
          message: 'Successfully saved configuration package.',
        }
      );
      return ok();
    },

    getSystemSettings(): SystemSettings {
      const electionId = store.getCurrentElectionId();
      if (!electionId) {
        return DEFAULT_SYSTEM_SETTINGS;
      }

      return store.getSystemSettings(electionId);
    },

    async listPotentialElectionPackagesOnUsbDrive(): Promise<
      Result<FileSystemEntry[], ListDirectoryError>
    > {
      const usbDriveStatus = await usbDriveAdapter.status();

      if (usbDriveStatus.status !== 'mounted') {
        return err({
          type: 'no-entity',
          message: 'No mounted USB drive found',
        });
      }

      const potentialElectionPackages: FileSystemEntry[] = [];

      for await (const result of listDirectory(usbDriveStatus.mountpoint, {
        depth: 3,
        excludeHidden: true,
      })) {
        // @coverage-exclude
        if (result.isErr()) {
          return result;
        }

        const entry = result.ok();

        if (
          entry.type === FileSystemEntryType.File &&
          entry.name.endsWith('.zip') &&
          !isBallotsZipFileName(entry.name)
        ) {
          potentialElectionPackages.push(entry);
        }
      }

      return ok(
        // Most recent first
        [...potentialElectionPackages].sort(
          (a, b) => b.ctime.getTime() - a.ctime.getTime()
        )
      );
    },

    // `configure` and `unconfigure` handle changes to the election definition
    async configure(input: {
      electionFilePath: string;
    }): Promise<
      Result<{ electionId: Id }, ElectionPackageError | FileNotOnUsbDriveError>
    > {
      if (!isImportableFilePath(input.electionFilePath)) {
        const error = { type: 'file-not-on-usb-drive' } as const;
        await logger.logAsCurrentRole(LogEventId.ElectionConfigured, {
          message: `Error configuring machine.`,
          disposition: 'failure',
          errorDetails: JSON.stringify(error),
        });
        return err(error);
      }
      assert(
        !isElectionPackageBuildRunning(store),
        'Cannot configure VxAdmin while an election definition is being finalized'
      );

      // For the dev flow of configuring with a bare election.json, wrap it
      // in a minimal election package zip on disk, so that the rest of
      // configuration has a single file-path-based flow.
      let packagePath = input.electionFilePath;
      if (input.electionFilePath.endsWith('.json')) {
        const electionDefinitionResult = await readElection(
          input.electionFilePath
        );
        if (electionDefinitionResult.isErr()) {
          const error = {
            type: 'invalid-election',
            message: electionDefinitionResult.err().toString(),
          } as const;
          await logger.logAsCurrentRole(LogEventId.ElectionConfigured, {
            message: `Error configuring machine.`,
            disposition: 'failure',
            errorDetails: JSON.stringify(error),
          });
          return err(error);
        }
        const electionDefinition = electionDefinitionResult.ok();
        const systemSettings = DEFAULT_SYSTEM_SETTINGS;

        // Unique per request so that concurrent configure calls can't
        // clobber each other's files. (A zip can't be piped through memory
        // instead: reading one requires random access to seek the central
        // directory at the end of the file.)
        packagePath = join(
          workspace.path,
          `imported-election-package-${randomUUID()}.zip`
        );
        const zipStream = new ZipStream();
        const writePromise = pipeline(
          zipStream,
          createWriteStream(packagePath)
        );
        await addFileToZipStream(zipStream, {
          path: ElectionPackageFileName.ELECTION,
          contents: electionDefinition.electionData,
        });
        await addFileToZipStream(zipStream, {
          path: ElectionPackageFileName.METADATA,
          contents: JSON.stringify(LATEST_METADATA, null, 2),
        });
        await addFileToZipStream(zipStream, {
          path: ElectionPackageFileName.SYSTEM_SETTINGS,
          contents: JSON.stringify(systemSettings, null, 2),
        });
        // appStrings.json is required in every package; a bare election.json
        // has no app strings, so write an empty one (UI strings still come
        // from the election's ballotStrings).
        await addFileToZipStream(zipStream, {
          path: ElectionPackageFileName.APP_STRINGS,
          contents: JSON.stringify({}, null, 2),
        });
        zipStream.finish();
        await writePromise;
      }

      try {
        const result = await configureFromElectionPackageFile({
          store,
          logger,
          packagePath,
        });
        if (
          result.isOk() &&
          isElectionDefinitionEnabled() &&
          store.electionDefinition.getElectionInfo() === undefined
        ) {
          const { electionId } = result.ok();
          const importResult = importConfiguredElection({
            store: store.electionDefinition,
            election: assertDefined(store.getElection(electionId))
              .electionDefinition.election,
            systemSettings: store.getSystemSettings(electionId),
            stateCode: assertDefined(getMachineState()).stateCode,
          });
          await logger.logAsCurrentRole(
            LogEventId.ElectionDefinitionCreated,
            importResult.isOk()
              ? {
                  message:
                    'Added the configured election to the election definition area as read-only.',
                  disposition: 'success',
                }
              : {
                  message: `The configured election can't be viewed in the election definition area: ${importResult.err()}`,
                  disposition: 'failure',
                }
          );
        }
        return result;
      } finally {
        // Clean up the temporary package built from a bare election.json,
        // even when configuration fails partway
        if (packagePath !== input.electionFilePath) {
          await rm(packagePath, { force: true });
        }
      }
    },

    async unconfigure(): Promise<void> {
      assert(
        !isElectionPackageBuildRunning(store),
        'Cannot unconfigure VxAdmin while an election definition is being finalized'
      );
      await store.reset();
      await logger.logAsCurrentRole(LogEventId.ElectionUnconfigured, {
        disposition: 'success',
      });
    },

    // use null because React Query does not allow undefined as a query result
    getCurrentElectionMetadata(): ElectionRecord | null {
      const currentElectionId = store.getCurrentElectionId();
      if (currentElectionId) {
        const electionRecord = store.getElection(currentElectionId);
        assert(electionRecord);
        return electionRecord;
      }

      return null;
    },

    getRegisteredVoterCounts(): ElectionRegisteredVoterCountsByParty | null {
      const currentElectionId = store.getCurrentElectionId();
      if (!currentElectionId) {
        return null;
      }
      return store.getRegisteredVoterCounts(currentElectionId) ?? null;
    },

    async updateRegisteredVoterCountsAfterConfiguration(input: {
      precincts: readonly PrecinctRegisteredVoterCounts[];
    }): Promise<Result<void, RegisteredVoterCountsUpdateError>> {
      const electionId = loadCurrentElectionIdOrThrow(workspace);
      const {
        electionDefinition: { election },
        isOfficialResults,
      } = assertDefined(store.getElection(electionId));
      assert(
        !isOfficialResults,
        'Cannot edit registered voter counts after results are official'
      );
      const updates = input.precincts.map(
        ({ precinctId, registeredVoterCounts }) => {
          const precinct = assertDefined(
            election.precincts.find(({ id }) => id === precinctId),
            'Precinct not found'
          );
          const parsed =
            registeredVoterCounts === undefined
              ? undefined
              : unsafeParse(
                  PrecinctRegisteredVoterCountByPartyEntrySchema,
                  registeredVoterCounts
                );
          assert(
            parsed === undefined ||
              registeredVoterCountsMatchPrecinct(precinct, parsed),
            'Registered voter counts do not match the precinct'
          );
          return { precinctId, registeredVoterCounts: parsed };
        }
      );
      const precinctIds = updates
        .map(({ precinctId }) => precinctId)
        .join(', ');
      if (
        !updates.every(
          ({ registeredVoterCounts }) =>
            registeredVoterCounts === undefined ||
            hasOnlyElectionParties(registeredVoterCounts, election.parties)
        )
      ) {
        await logger.logAsCurrentRole(LogEventId.RegisteredVoterCountsUpdated, {
          message: `Error updating registered voter counts for precincts ${precinctIds} in the configured election: registered voter counts include a party that is not in the election.`,
          disposition: 'failure',
        });
        return err('invalid-registered-voter-count-party');
      }
      store.updateRegisteredVoterCounts(electionId, updates);
      await logger.logAsCurrentRole(LogEventId.RegisteredVoterCountsUpdated, {
        message: `Updated registered voter counts for precincts ${precinctIds} in the configured election.`,
        disposition: 'success',
      });
      return ok();
    },

    async markResultsOfficial(): Promise<void> {
      store.setElectionResultsOfficial(
        loadCurrentElectionIdOrThrow(workspace),
        true
      );

      await logger.logAsCurrentRole(LogEventId.MarkedTallyResultsOfficial, {
        message:
          'User has marked the tally results as official, no more cast vote record files can be loaded.',
        disposition: 'success',
        official: true,
      });
    },

    async revertResultsToUnofficial(): Promise<void> {
      store.setElectionResultsOfficial(
        loadCurrentElectionIdOrThrow(workspace),
        false
      );

      await logger.logAsCurrentRole(LogEventId.MarkedTallyResultsOfficial, {
        message: 'User reverted the tally results to unofficial.',
        disposition: 'success',
        official: false,
      });
    },

    async listCastVoteRecordFilesOnUsb() {
      const electionRecord = assertDefined(getCurrentElectionRecord(workspace));
      const { electionDefinition } = electionRecord;

      const usbDriveStatus = await usbDriveAdapter.status();

      const listResult:
        | ListCastVoteRecordExportsInDirectory
        | Err<'no-usb-drive'> =
        usbDriveStatus.status === 'mounted'
          ? await listCastVoteRecordExportsInDirectory(
              join(
                usbDriveStatus.mountpoint,
                getCastVoteRecordsPath(electionDefinition)
              )
            )
          : err('no-usb-drive');

      if (listResult.isErr()) {
        await logger.logAsCurrentRole(
          LogEventId.ListCastVoteRecordExportsOnUsbDrive,
          {
            disposition: 'failure',
            message: 'Error listing cast vote record exports on USB drive.',
            reason: listResult.err(),
          }
        );
        return [];
      }
      const castVoteRecordExportSummaries = listResult.ok();
      await logger.logAsCurrentRole(
        LogEventId.ListCastVoteRecordExportsOnUsbDrive,
        {
          disposition: 'success',
          message: `Found ${castVoteRecordExportSummaries.length} cast vote record export(s) on USB drive.`,
        }
      );
      return castVoteRecordExportSummaries;
    },

    getCastVoteRecordFiles(): CastVoteRecordFileRecord[] {
      return store.getCvrFiles(loadCurrentElectionIdOrThrow(workspace));
    },

    async addCastVoteRecordFile(input: {
      path: string;
    }): Promise<Result<CvrFileImportInfo, ImportCastVoteRecordsError>> {
      await logger.logAsCurrentRole(LogEventId.ImportCastVoteRecordsInit, {
        message: 'Importing cast vote records...',
      });
      const exportDirectoryPath =
        // For manual export selection, users must select the contained metadata file as a proxy
        // for the export directory since the UI doesn't support directory selection
        path.basename(input.path) === CastVoteRecordExportFileName.METADATA
          ? path.dirname(input.path)
          : input.path;
      const importResult = await importCastVoteRecords(
        store,
        exportDirectoryPath,
        logger
      );
      if (importResult.isErr()) {
        await logger.logAsCurrentRole(
          LogEventId.ImportCastVoteRecordsComplete,
          {
            disposition: 'failure',
            message: 'Error importing cast vote records.',
            exportDirectoryPath,
            errorDetails: JSON.stringify(importResult.err()),
          }
        );
      } else {
        const { alreadyPresent: numAlreadyPresent, newlyAdded: numNewlyAdded } =
          importResult.ok();
        let message = `Successfully imported ${numNewlyAdded} cast vote record(s).`;
        if (numAlreadyPresent > 0) {
          message += ` Ignored ${numAlreadyPresent} duplicate(s).`;
        }
        await logger.logAsCurrentRole(
          LogEventId.ImportCastVoteRecordsComplete,
          {
            disposition: 'success',
            message,
            exportDirectoryPath,
          }
        );
      }
      return importResult;
    },

    async deleteCvrFile(input: { fileId: Id }): Promise<void> {
      const electionId = loadCurrentElectionIdOrThrow(workspace);

      await logger.logAsCurrentRole(LogEventId.DeleteCvrFileInit, {
        message: `Removing CVR file ${input.fileId}...`,
      });

      const deleted = store.deleteCvrFile({ electionId, fileId: input.fileId });
      if (!deleted) {
        return logger.logAsCurrentRole(LogEventId.DeleteCvrFileComplete, {
          disposition: 'failure',
          message: `CVR file ${input.fileId} not found.`,
        });
      }

      const batchIds = deleted.batchIds.join(', ');
      await logger.logAsCurrentRole(LogEventId.DeleteCvrFileComplete, {
        disposition: 'success',
        message: `Removed CVR file ${deleted.filename}, batches ${batchIds}.`,
      });
    },

    async clearCastVoteRecordFiles(): Promise<void> {
      await logger.logAsCurrentRole(
        LogEventId.ClearImportedCastVoteRecordsInit,
        {
          message: 'Clearing imported cast vote records...',
        }
      );
      const electionId = loadCurrentElectionIdOrThrow(workspace);
      store.deleteCastVoteRecordFiles(electionId);
      store.setElectionResultsOfficial(electionId, false);
      await logger.logAsCurrentRole(
        LogEventId.ClearImportedCastVoteRecordsComplete,
        {
          disposition: 'success',
          message: 'Successfully cleared all imported cast vote records.',
        }
      );
    },

    getCastVoteRecordFileMode(): CvrFileMode {
      return store.getCurrentCvrFileModeForElection(
        loadCurrentElectionIdOrThrow(workspace)
      );
    },

    adjudicateCvr(input: AdjudicatedCvr): Result<void, AdjudicationError> {
      const { machineId } = getMachineConfig();
      if (store.getIsClientAdjudicationEnabled()) {
        const electionId = loadCurrentElectionIdOrThrow(workspace);
        if (
          !store.isCvrAdjudicated({ cvrId: input.cvrId }) &&
          !store.hasBallotClaim({ electionId, cvrId: input.cvrId, machineId })
        ) {
          return err({ type: 'claim-failed' });
        }
      }
      adjudicateCvr(input, machineId, store, logger);
      return ok();
    },

    getWriteInCandidates(
      input: {
        contestIds?: ContestId[];
      } = {}
    ): WriteInCandidateRecord[] {
      return store.getWriteInCandidates({
        electionId: loadCurrentElectionIdOrThrow(workspace),
        ...input,
      });
    },

    getQualifiedWriteInCandidates(): QualifiedWriteInCandidateRecord[] {
      return store.getQualifiedWriteInCandidates({
        electionId: loadCurrentElectionIdOrThrow(workspace),
      });
    },

    addWriteInCandidate(input: {
      contestId: ContestId;
      name: string;
    }): WriteInCandidateRecord {
      return store.addWriteInCandidate({
        electionId: loadCurrentElectionIdOrThrow(workspace),
        ...input,
      });
    },

    async updateQualifiedWriteInCandidates(input: {
      newCandidates: Array<{ contestId: ContestId; name: string }>;
      deletedCandidateIds: Id[];
    }): Promise<{ affectedBallotCount: number }> {
      const electionId = loadCurrentElectionIdOrThrow(workspace);
      const result = store.updateQualifiedWriteInCandidates({
        electionId,
        ...input,
      });
      await logger.logAsCurrentRole(
        LogEventId.QualifiedWriteInCandidateUpdated,
        {
          message: `Updated qualified write-in candidates: ${input.newCandidates.length} added, ${input.deletedCandidateIds.length} deleted. ${result.affectedBallotCount} ballot(s) marked for re-adjudication.`,
          disposition: 'success',
        }
      );
      return result;
    },

    getBallotAdjudicationQueue(input: { escalatedOnly?: boolean } = {}): Id[] {
      return store.getBallotAdjudicationQueue({
        electionId: loadCurrentElectionIdOrThrow(workspace),
        escalatedOnly: input.escalatedOnly,
      });
    },

    getBallotAdjudicationQueueMetadata(): BallotAdjudicationQueueMetadata {
      return store.getBallotAdjudicationQueueMetadata({
        electionId: loadCurrentElectionIdOrThrow(workspace),
      });
    },

    /**
     * Atomically claim a ballot for adjudication and return its data,
     * both read under the same SQL transaction.
     */
    claimAndLoadBallot(input: {
      cvrId: Id;
    }): Result<
      { cvrId: Id; data: BallotAdjudicationData } | undefined,
      AdjudicationError
    > {
      const electionId = loadCurrentElectionIdOrThrow(workspace);
      if (!store.getIsClientAdjudicationEnabled()) {
        return ok({
          cvrId: input.cvrId,
          data: store.getBallotAdjudicationData({
            electionId,
            cvrId: input.cvrId,
          }),
        });
      }
      return store.claimAndLoadBallotData({
        electionId,
        cvrId: input.cvrId,
        machineId: getMachineConfig().machineId,
      });
    },

    releaseBallotAdjudicationClaim(input: { cvrId: Id }): void {
      if (!store.getIsClientAdjudicationEnabled()) return;
      store.releaseBallotClaim({
        electionId: loadCurrentElectionIdOrThrow(workspace),
        cvrId: input.cvrId,
        machineId: getMachineConfig().machineId,
      });
    },

    getNextCvrIdForBallotAdjudication(
      input: { afterCvrId?: Id; escalatedOnly?: boolean } = {}
    ): Id | null {
      return (
        store.getNextCvrIdForBallotAdjudication({
          electionId: loadCurrentElectionIdOrThrow(workspace),
          machineId: getMachineConfig().machineId,
          afterCvrId: input.afterCvrId,
          escalatedBallotFilter: input.escalatedOnly ? 'only' : undefined,
        }) ?? null
      );
    },

    getBallotImages(input: { cvrId: Id }): Promise<BallotImages> {
      return getBallotImages({
        store: workspace.store,
        cvrId: input.cvrId,
      });
    },

    async deleteAllManualResults(): Promise<void> {
      store.deleteAllManualResults({
        electionId: loadCurrentElectionIdOrThrow(workspace),
      });
      await logger.logAsCurrentRole(LogEventId.ManualTallyDataRemoved, {
        message: 'User removed all manually entered tally data.',
        disposition: 'success',
      });
    },

    async deleteManualResults(input: ManualResultsIdentifier): Promise<void> {
      store.deleteManualResults({
        electionId: loadCurrentElectionIdOrThrow(workspace),
        ...input,
      });
      await logger.logAsCurrentRole(LogEventId.ManualTallyDataRemoved, {
        message:
          'User removed manually entered tally data for a particular ballot style, precinct, and voting method.',
        ...input,
        disposition: 'success',
      });
    },

    async setManualResults(
      input: ManualResultsIdentifier & {
        manualResults: Tabulation.ManualElectionResults;
      }
    ): Promise<void> {
      const electionId = loadCurrentElectionIdOrThrow(workspace);
      await transformWriteInsAndSetManualResults({
        manualResults: input.manualResults,
        electionId,
        store,
        precinctId: input.precinctId,
        ballotStyleGroupId: input.ballotStyleGroupId,
        votingMethod: input.votingMethod,
      });

      await logger.logAsCurrentRole(LogEventId.ManualTallyDataEdited, {
        disposition: 'success',
        message:
          'User added or edited manually entered tally data for a particular ballot style, precinct, and voting method.',
        ballotCount: input.manualResults.ballotCount,
        ballotStyleGroupId: input.ballotStyleGroupId,
        precinctId: input.precinctId,
        ballotType: input.votingMethod,
      });
    },

    getManualResults(
      input: ManualResultsIdentifier
    ): ManualResultsRecord | null {
      const electionId = loadCurrentElectionIdOrThrow(workspace);
      const {
        electionDefinition: { election },
      } = assertDefined(store.getElection(electionId));
      assert(!isCombinedBallotPrimary(election));
      const [manualResultsRecord] = store.getManualResults({
        election,
        electionId,
        filter: {
          precinctIds: [input.precinctId],
          ballotStyleGroupIds: [input.ballotStyleGroupId],
          votingMethods: [input.votingMethod],
        },
      });

      return manualResultsRecord ?? null;
    },

    getManualResultsMetadata(): ManualResultsMetadata[] {
      const electionId = loadCurrentElectionIdOrThrow(workspace);
      const {
        electionDefinition: { election },
      } = assertDefined(store.getElection(electionId));
      const manualResultsRecords = store.getManualResults({
        election,
        electionId,
      });
      return manualResultsRecords.map((record) => {
        const { manualResults, ...metadata } = record;
        return {
          ...metadata,
          ballotCount: manualResults.ballotCount,
          ...getManualResultsProgress(election, record),
        };
      });
    },

    // Parses the given ERR file and treats it as manual results.
    async importElectionResultsReportingFile(
      input: ManualResultsIdentifier & {
        filepath: string;
      }
    ): Promise<Result<void, ImportElectionResultsReportingError>> {
      const electionId = loadCurrentElectionIdOrThrow(workspace);
      const electionRecord = store.getElection(electionId);
      assert(electionRecord);
      const { electionDefinition } = electionRecord;
      const { election } = electionDefinition;

      // Get the set of valid candidate IDs. File conversion will error
      // if it encounters a non-write-in candidate ID not in this list.
      const candidateIds = new Set<string>();
      for (const contest of election.contests) {
        if (contest.type === 'candidate') {
          for (const candidate of contest.candidates) {
            candidateIds.add(candidate.id);
          }
        }
      }

      const parseResult = await parseElectionResultsReportingFile(
        input.filepath,
        logger
      );

      if (parseResult.isErr()) {
        // Logging is handled by parseElectionResultsReportingFile
        return err({ type: 'parsing-failed' });
      }

      const electionReport = parseResult.ok();
      const wrappedManualResults =
        convertElectionResultsReportingReportToVxManualResults(
          electionReport,
          candidateIds
        );

      if (wrappedManualResults.isErr()) {
        await logger.logAsCurrentRole(LogEventId.ParseError, {
          message: 'Error converting ERR file to VX format',
          error: wrappedManualResults.err().message,
        });
        return err({ type: 'conversion-failed' });
      }

      const manualResults = wrappedManualResults.ok();

      // Filter down to the contests for the specified ballot style group
      const contestsForBallotStyleGroup = getContests({
        election,
        ballotStyle: assertDefined(
          getBallotStyleGroup({
            election,
            ballotStyleGroupId: input.ballotStyleGroupId,
          })
        ),
      });
      const contestIdsForBallotStyleGroup = new Set(
        contestsForBallotStyleGroup.map((contest) => contest.id)
      );
      const contestResultsForBallotStyleGroup = Object.fromEntries(
        Object.entries(manualResults.contestResults).filter(([contestId]) =>
          contestIdsForBallotStyleGroup.has(contestId)
        )
      );

      // The manual tally entry schema includes an overall ballot count for a ballot style group
      // and contest-level overrides. For most CDF ERR imports, we expect the ballot counts to be
      // the same for all contests in the ballot style group. One known exception is when we have a
      // non-partisan contest in a primary. The ballot count for this contest will be double others
      // if there are two parties, triple if there are three, etc. It's for this case that we opt
      // for the minimum for the overall ballot count for the ballot style group.
      const ballotCountForBallotStyleGroup = Math.min(
        ...Object.entries(contestResultsForBallotStyleGroup).map(
          ([, contestResults]) => contestResults.ballots
        )
      );

      const manualResultsForBallotStyleGroup: Tabulation.ManualElectionResults =
        {
          ballotCount: ballotCountForBallotStyleGroup,
          contestResults: contestResultsForBallotStyleGroup,
        };

      await transformWriteInsAndSetManualResults({
        manualResults: manualResultsForBallotStyleGroup,
        electionId,
        store,
        precinctId: input.precinctId,
        ballotStyleGroupId: input.ballotStyleGroupId,
        votingMethod: input.votingMethod,
      });

      await logger.logAsCurrentRole(
        LogEventId.ElectionResultsReportingTallyFileImported,
        {
          disposition: 'success',
          message:
            'User imported an Election Results Reporting file with tally data for a particular ballot style, precinct, and voting method.',
          ballotCount: manualResultsForBallotStyleGroup.ballotCount,
          ballotStyleGroupId: input.ballotStyleGroupId,
          precinctId: input.precinctId,
          ballotType: input.votingMethod,
        }
      );

      return ok();
    },

    getScannerBatches(): ScannerBatch[] {
      return store.getScannerBatches(loadCurrentElectionIdOrThrow(workspace));
    },

    async getTallyReportPreview(
      input: TallyReportSpec
    ): Promise<TallyReportPreview> {
      return generateTallyReportPreview({
        store,
        allTallyReportResults: await getTallyReportResults(store, input),
        ...input,
        logger,
      });
    },

    async printTallyReport(input: TallyReportSpec): Promise<void> {
      return printTallyReport({
        store,
        allTallyReportResults: await getTallyReportResults(store, input),
        ...input,
        logger,
        printer,
      });
    },

    async exportTallyReportPdf(
      input: TallyReportSpec & { filename: string }
    ): Promise<ExportDataResult> {
      return await exportTallyReportPdf({
        store,
        allTallyReportResults: await getTallyReportResults(store, input),
        usbDrive: usbDriveAdapter,
        logger,
        ...input,
      });
    },

    async exportTallyReportCsv(
      input: TallyReportSpec & {
        filename: string;
      }
    ): Promise<ExportDataResult> {
      assert(
        !input.filter.partyIds,
        'Filter by party not supported in CSV export'
      );
      assert(
        !input.groupBy.groupByParty,
        'Group by party not supported in CSV export'
      );

      debug('exporting tally report CSV file: %o', input);
      const electionRecord = assertDefined(getCurrentElectionRecord(workspace));
      const { electionDefinition } = electionRecord;

      const exporter = buildExporter(usbDriveAdapter);
      const reportsDirectoryPath =
        generateReportsDirectoryPath(electionDefinition);
      const exportFileResult = await exporter.exportDataToUsbDrive(
        reportsDirectoryPath,
        input.filename,
        generateTallyReportCsv({
          store,
          filter: convertFrontendFilter(store, input.filter),
          groupBy: input.groupBy,
          filename: input.filename,
          redactBelowBallotCount:
            (input.redactLowBallotCounts ?? true)
              ? getRedactBelowBallotCount(
                  store.getSystemSettings(electionRecord.id)
                )
              : undefined,
        })
      );

      const reportPath = join(reportsDirectoryPath, input.filename);
      await logger.logAsCurrentRole(LogEventId.FileSaved, {
        disposition: exportFileResult.isOk() ? 'success' : 'failure',
        message: `${
          exportFileResult.isOk() ? 'Saved' : 'Failed to save'
        } tally report CSV file to ${reportPath} on the USB drive.${
          input.redactLowBallotCounts === false
            ? ' Results below the minimum ballot count were not redacted.'
            : ''
        }`,
        path: reportPath,
      });

      return exportFileResult;
    },

    async exportCdfElectionResultsReport(input: {
      filename: string;
    }): Promise<ExportDataResult> {
      const electionId = loadCurrentElectionIdOrThrow(workspace);
      const electionRecord = store.getElection(electionId);
      assert(electionRecord);
      const {
        isOfficialResults,
        electionDefinition,
        electionDefinition: { election },
      } = electionRecord;

      const isTestMode =
        store.getCurrentCvrFileModeForElection(electionId) === 'test';
      const writeInCandidates = store.getWriteInCandidates({ electionId });

      const electionResults = groupMapToGroupList(
        await tabulateElectionResults({
          electionId,
          store,
          includeWriteInAdjudicationResults: true,
          includeManualResults: true,
        })
      )[0];
      assert(electionResults);

      debug('exporting CDF election results report JSON file: %o', input);

      const exporter = buildExporter(usbDriveAdapter);
      const reportsDirectoryPath =
        generateReportsDirectoryPath(electionDefinition);
      const exportFileResult = await exporter.exportDataToUsbDrive(
        reportsDirectoryPath,
        input.filename,
        JSON.stringify(
          buildElectionResultsReport({
            election,
            electionResults,
            isOfficialResults,
            isTestMode,
            writeInCandidates,
            machineConfig: getMachineConfig(),
          })
        )
      );

      const reportPath = join(reportsDirectoryPath, input.filename);
      await logger.logAsCurrentRole(LogEventId.FileSaved, {
        disposition: exportFileResult.isOk() ? 'success' : 'failure',
        message: `${
          exportFileResult.isOk() ? 'Saved' : 'Failed to save'
        } CDF election results report JSON file to ${reportPath} on the USB drive.`,
        path: reportPath,
      });

      return exportFileResult;
    },

    getTotalBallotCount(): number {
      const [cardCounts] = getCardCounts(store, {
        filter: {},
        groupBy: {},
      });
      assert(cardCounts);
      return getBallotCount(cardCounts);
    },

    async getBallotCountReportPreview(
      input: BallotCountReportSpec
    ): Promise<BallotCountReportPreview> {
      return generateBallotCountReportPreview({
        store,
        allCardCounts: getCardCounts(store, input),
        ...input,
        logger,
      });
    },

    async printBallotCountReport(input: BallotCountReportSpec): Promise<void> {
      return printBallotCountReport({
        store,
        allCardCounts: getCardCounts(store, input),
        ...input,
        logger,
        printer,
      });
    },

    async exportBallotCountReportPdf(
      input: BallotCountReportSpec & { filename: string }
    ): Promise<ExportDataResult> {
      return exportBallotCountReportPdf({
        store,
        allCardCounts: getCardCounts(store, input),
        usbDrive: usbDriveAdapter,
        logger,
        ...input,
      });
    },

    async exportBallotCountReportCsv(
      input: BallotCountReportSpec & {
        filename: string;
      }
    ): Promise<ExportDataResult> {
      debug('exporting ballot count report CSV file: %o', input);
      const electionRecord = assertDefined(getCurrentElectionRecord(workspace));
      const { electionDefinition } = electionRecord;

      const exporter = buildExporter(usbDriveAdapter);
      const reportsDirectoryPath =
        generateReportsDirectoryPath(electionDefinition);
      const exportFileResult = await exporter.exportDataToUsbDrive(
        reportsDirectoryPath,
        input.filename,
        generateBallotCountReportCsv({
          store,
          filter: convertFrontendFilter(store, input.filter),
          groupBy: input.groupBy,
          includeSheetCounts: input.includeSheetCounts,
          filename: input.filename,
        })
      );

      const reportPath = join(reportsDirectoryPath, input.filename);
      await logger.logAsCurrentRole(LogEventId.FileSaved, {
        disposition: exportFileResult.isOk() ? 'success' : 'failure',
        message: `${
          exportFileResult.isOk() ? 'Saved' : 'Failed to save'
        } ballot count report CSV file to ${reportPath} on the USB drive.`,
        path: reportPath,
      });

      return exportFileResult;
    },

    async getWriteInAdjudicationReportPreview(): Promise<WriteInAdjudicationReportPreview> {
      return generateWriteInAdjudicationReportPreview({
        store,
        electionWriteInSummary: getElectionWriteInSummary(store),
        logger,
      });
    },

    async printWriteInAdjudicationReport(): Promise<void> {
      return printWriteInAdjudicationReport({
        store,
        electionWriteInSummary: getElectionWriteInSummary(store),
        logger,
        printer,
      });
    },

    async exportWriteInAdjudicationReportPdf(input: {
      filename: string;
    }): Promise<ExportDataResult> {
      return exportWriteInAdjudicationReportPdf({
        store,
        electionWriteInSummary: getElectionWriteInSummary(store),
        usbDrive: usbDriveAdapter,
        logger,
        filename: input.filename,
      });
    },

    async getWriteInImageReportPreview(input: {
      contestId: ContestId;
    }): Promise<WriteInImageReportPreview> {
      return generateWriteInImageReportPreview({
        store,
        contestId: input.contestId,
        logger,
      });
    },

    async printWriteInImageReport(input: {
      contestId: ContestId;
    }): Promise<void> {
      return printWriteInImageReport({
        store,
        contestId: input.contestId,
        logger,
        printer,
      });
    },

    async exportWriteInImageReportPdf(input: {
      contestId: ContestId;
      filename: string;
    }): Promise<ExportDataResult> {
      return exportWriteInImageReportPdf({
        store,
        contestId: input.contestId,
        usbDrive: usbDriveAdapter,
        logger,
        filename: input.filename,
      });
    },

    async getVoterTurnoutReportPreview(): Promise<VoterTurnoutReportPreview> {
      return generateVoterTurnoutReportPreview({
        store,
        cardCountsList: getVoterTurnoutCardCounts(store),
        logger,
      });
    },

    async printVoterTurnoutReport(): Promise<void> {
      return printVoterTurnoutReport({
        store,
        cardCountsList: getVoterTurnoutCardCounts(store),
        logger,
        printer,
      });
    },

    async exportVoterTurnoutReportPdf(input: {
      filename: string;
    }): Promise<ExportDataResult> {
      return exportVoterTurnoutReportPdf({
        store,
        cardCountsList: getVoterTurnoutCardCounts(store),
        usbDrive: usbDriveAdapter,
        logger,
        filename: input.filename,
      });
    },

    addDiagnosticRecord(input: Omit<DiagnosticRecord, 'timestamp'>): void {
      store.addDiagnosticRecord(input);
      void logger.logAsCurrentRole(LogEventId.DiagnosticComplete, {
        disposition: input.outcome === 'pass' ? 'success' : 'failure',
        message: `Diagnostic (${input.type}) completed with outcome: ${input.outcome}.`,
      });
    },

    getMostRecentPrinterDiagnostic(): DiagnosticRecord | null {
      return store.getMostRecentDiagnosticRecord('test-print') ?? null;
    },

    async printTestPage(): Promise<void> {
      await printTestPage({
        printer,
        logger,
      });
    },

    async saveReadinessReport(): Promise<ExportDataResult> {
      return saveReadinessReport({
        workspace,
        printer,
        usbDrive: usbDriveAdapter,
        logger,
      });
    },

    getLiveReportsPollingPlaces(): Result<PollingPlace[], 'no-cvrs-loaded'> {
      const electionId = loadCurrentElectionIdOrThrow(workspace);
      return getLiveReportsPollingPlaces({ electionId, store });
    },

    async getLiveResultsReportingUrl(input: {
      pollingPlaceId: string;
    }): Promise<string[]> {
      const electionId = loadCurrentElectionIdOrThrow(workspace);
      const { machineId } = getMachineConfig();
      const urls = await generateAdminLiveResultsReportingUrls({
        electionId,
        store,
        pollingPlaceId: input.pollingPlaceId,
        signingMachineId: machineId,
        pollsTransitionTimestamp: Date.now(),
      });
      await logger.logAsCurrentRole(LogEventId.LiveReportingUrlViewer, {
        message: `Generated signed live results reporting URL for polling place ${input.pollingPlaceId}.`,
        disposition: 'success',
        pollingPlaceId: input.pollingPlaceId,
      });
      return urls;
    },

    async getBackupDriveStatus(): Promise<UsbDriveStatus> {
      return backupDriveAdapter.status();
    },

    async getLastBackupOnDrive(): Promise<
      Result<
        BackupDetails | null,
        ListBackupsError | BackupOpenError | ReadManifestError
      >
    > {
      const backupDriveStatus = await backupDriveAdapter.status();
      if (backupDriveStatus.status !== 'mounted') return ok(null);
      const electionBackupName = assertDefined(
        store.getElectionBasedSubfolderName(
          loadCurrentElectionIdOrThrow(workspace)
        )
      );
      const backupRoot = new BackupRoot(backupDriveStatus.mountpoint);
      const backups = await backupRoot.listBackups();
      if (backups.isErr()) return backups;
      const lastBackup = backups
        .ok()
        .find(
          (backup) => backup.path === backupRoot.pathFor(electionBackupName)
        );
      if (!lastBackup) return ok(null);
      return lastBackup.readDetails();
    },

    async startBackup(): Promise<void> {
      assert(!currentBackup, 'Cannot start multiple backups at once');
      const backupDriveStatus = await backupDriveAdapter.status();
      assert(backupDriveStatus.status === 'mounted');
      const role = await getUserRole(auth, store);
      currentBackup = startBackup({
        workspace,
        target: backupDriveStatus.mountpoint,
        // Capture the current user role since they may log out during the backup
        logger: Logger.from(logger, () => Promise.resolve(role)),
      });
    },

    getBackupStatus(): BackupStatus | null {
      return currentBackup?.status() ?? null;
    },

    abortBackup(): void {
      currentBackup?.abort();
    },

    finishBackup(): void {
      assert(currentBackup?.status().status === 'ended');
      currentBackup = undefined;
    },

    getCandidateOrderings(input: {
      ballotStyleGroupId: string;
    }): CandidateOrderings | null {
      return store.getCandidateOrderings({
        ballotStyleGroupId: input.ballotStyleGroupId,
        electionId: loadCurrentElectionIdOrThrow(workspace),
      });
    },

    getMaxSheetsPerBallot(): number {
      return store.getMaxSheetsPerBallot({
        electionId: loadCurrentElectionIdOrThrow(workspace),
      });
    },

    isElectionDefinitionEnabled,

    ...createSystemCallApi({
      usbDrive: usbDriveAdapter,
      logger,
      machineId: getMachineConfig().machineId,
      codeVersion: getMachineConfig().codeVersion,
      workspacePath: workspace.path,
      // @coverage-exclude
      getAuthStatus: () =>
        auth.getAuthStatus(constructAuthMachineState(workspace.store)),
    }),
  });
}

/**
 * A type to be used by the frontend to create a Grout API client
 */
export type Api = ReturnType<typeof buildApi>;

/**
 * Builds an express application.
 */
export function buildApp({
  auth,
  workspace,
  machineMode,
  logger,
  multiUsbDrive,
  printer,
}: {
  auth: DippedSmartCardAuthApi;
  workspace: Workspace;
  machineMode: MachineModeController;
  logger: Logger;
  multiUsbDrive: MultiUsbDrive;
  printer: Printer;
}): Application {
  const app: Application = express();
  const usbDriveAdapter = createUsbDriveAdapter(multiUsbDrive, (drives) =>
    findDriveByPurpose(drives, 'data')
  );
  const api = buildApi({
    auth,
    workspace,
    machineMode,
    logger,
    multiUsbDrive,
    usbDriveAdapter,
    printer,
  });
  app.use(
    '/api/election-definition',
    grout.buildRouter(
      buildElectionDefinitionApi({
        auth,
        workspace,
        logger,
        usbDrive: usbDriveAdapter,
        printer,
      }),
      express
    )
  );
  app.use('/api', grout.buildRouter(api, express));
  return app;
}
