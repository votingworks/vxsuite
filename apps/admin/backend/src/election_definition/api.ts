import type { Buffer } from 'node:buffer';
import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DippedSmartCardAuthApi } from '@votingworks/auth';
import {
  type ExportDataResult,
  validateElectionDefinitionAgainstSystemLimits,
} from '@votingworks/backend';
import {
  assert,
  assertDefined,
  DateWithoutTime,
  err,
  find,
  ok,
  type Result,
  throwIllegalValue,
} from '@votingworks/basics';
import { readFile } from '@votingworks/fs';
import {
  type BallotLayoutSettings,
  type BallotLayoutSettingsUpdate,
  type BallotPreviewError,
  type ContestCreate,
  type ContestDelete,
  type ContestsReorder,
  type ContestUpdate,
  type DistrictsUpdate,
  type DuplicateContestError,
  type DuplicateDistrictError,
  type DuplicatePartyError,
  type DuplicatePrecinctError,
  type ElectionDefinitionMethods,
  type ElectionInfo,
  type ElectionInfoUpdate,
  ElectionInfoUpdateSchema,
  type ElectionInput,
  type FinalizeBlocker,
  getFinalizeBlocker,
  type PartiesUpdate,
  type PollingPlaceDelete,
  type PollingPlaceSet,
  type PrecinctCreate,
  type PrecinctDelete,
  type PrecinctUpdate,
  type RegisteredVoterCountsUpdate,
  type RegisteredVoterCountsUpdateError,
  type SetPollingPlaceError,
  type StateCode,
  defaultBallotTemplate,
  stateDefaultSystemSettings,
  straightPartyContestId,
  type StateFeaturesConfig,
} from '@votingworks/election-definition-backend';
import * as grout from '@votingworks/grout';
import {
  type BallotPreviewPdf,
  type BallotPreviewSpec,
  createPlaywrightRenderer,
  renderBallotPreview,
} from '@votingworks/hmpb';
import { LogEventId, type Logger } from '@votingworks/logging';
import {
  type BallotStyle,
  type District,
  type Contest,
  type ElectionId,
  type ElectionRegisteredVoterCountsByParty,
  HmpbBallotPaperSizeSchema,
  LanguageCode,
  type NonEnglishLanguageCode,
  type Party,
  type PollingPlace,
  pollingPlaceGenerateFromPrecinct,
  getPrecinctsWithoutAbsenteePollingPlace,
  hasPartialRegisteredVoterCounts,
  type Precinct,
  type SystemLimitViolation,
  unsafeParse,
} from '@votingworks/types';
import { type Printer, PrintSides } from '@votingworks/printing';
import type { UsbDrive } from '@votingworks/usb-drive';
import {
  generateId,
  type ImageFileReadError,
  isSystemAdministratorAuth,
  MAX_IMAGE_FILE_BYTES,
  validateRegisteredVoterCountBreakdowns,
} from '@votingworks/utils';
import { z } from 'zod/v4';
import { constructAuthMachineState } from '../util/auth.ts';
import { buildExporter } from '../util/exporter.ts';
import { sanitizeFilenameForUsbDrive } from '../util/filenames.ts';
import { isImportableFilePath } from '../util/usb_drive_files.ts';
import type { Workspace } from '../util/workspace.ts';
import {
  buildElectionPackage,
  clearElectionPackageFiles,
} from './election_package.ts';
import {
  createElectionDefinitionFromFile,
  describeElectionImportError,
  type ElectionImportError,
} from './election_import.ts';
import {
  type AudioImportResult,
  type AudioString,
  exportAudioFiles,
  importAudioFiles,
  loadStringsAndAudio,
} from './audio.ts';
import { getMachineState, isElectionDefinitionEnabled } from './state.ts';
import type { ElectionDefinitionPackage } from './store.ts';
import {
  loadTranslatedStringsForBallot,
  exportTranslations,
  loadStringsAndTranslations,
  importTranslations,
  type TranslatedString,
  type TranslationsImportResult,
} from './translations.ts';

/**
 * The election package of a finalized election definition, noting whether its
 * built ballot files are on this machine.
 */
export type ElectionPackageRenderingStatus =
  | Exclude<ElectionDefinitionPackage, { status: 'succeeded' }>
  | (Extract<ElectionDefinitionPackage, { status: 'succeeded' }> & {
      ballotFilesAvailable: boolean;
    });

function blankElectionInfo(
  electionId: ElectionId,
  stateCode: StateCode
): ElectionInfoUpdate {
  return {
    electionId,
    type: 'general',
    primaryType: null,
    date: DateWithoutTime.today(),
    title: '',
    state: stateCode,
    jurisdictionName: '',
    seal: '',
    languageCodes: [LanguageCode.ENGLISH],
  };
}

function describePartyError({ code, partyId }: DuplicatePartyError): string {
  switch (code) {
    case 'duplicate-name':
      return `party ${partyId} has a duplicate short name`;
    case 'duplicate-full-name':
      return `party ${partyId} has a duplicate full name`;
    case 'duplicate-abbrev':
      return `party ${partyId} has a duplicate abbreviation`;
    case 'duplicate-contest':
      return `deleting party ${partyId} would make two contests the same`;
    default:
      throwIllegalValue(code);
  }
}

function describeContestError(
  error: DuplicateContestError,
  contest: Contest
): string {
  switch (error) {
    case 'duplicate-contest':
      return contest.type === 'yesno'
        ? 'another contest has the same district and title'
        : 'another contest has the same district, title, seats, term and party';
    case 'duplicate-candidate':
      return 'two of its candidates have the same name';
    case 'duplicate-option':
      return 'two of its options have the same label';
    default:
      throwIllegalValue(error);
  }
}

function describePrecinctError(error: DuplicatePrecinctError): string {
  switch (error) {
    case 'duplicate-precinct-name':
      return 'another precinct has the same name';
    case 'duplicate-split-name':
      return 'two of its splits have the same name';
    case 'duplicate-split-districts':
      return 'two of its splits have the same districts';
    default:
      throwIllegalValue(error);
  }
}

function describePollingPlaceError(error: SetPollingPlaceError): string {
  switch (error) {
    case 'duplicate-name':
      return 'another polling place of the same type has the same name';
    case 'invalid-precinct':
      return 'one of its precincts is not in the election';
    default:
      throwIllegalValue(error);
  }
}

async function requireElectionDefinitionAccess({
  auth,
  workspace,
}: {
  auth: DippedSmartCardAuthApi;
  workspace: Workspace;
}): Promise<void> {
  if (!isElectionDefinitionEnabled()) {
    throw new grout.UserError('election-definition:disabled');
  }
  const authStatus = await auth.getAuthStatus(
    constructAuthMachineState(workspace.store)
  );
  if (!isSystemAdministratorAuth(authStatus)) {
    throw new grout.UserError('auth:forbidden');
  }
}

type BallotPreviewInput = ElectionInput & BallotPreviewSpec;

function createElectionDefinitionApiMethods({
  workspace,
  logger,
  usbDrive,
  printer,
}: {
  workspace: Workspace;
  logger: Logger;
  usbDrive: UsbDrive;
  printer: Printer;
}) {
  const { store } = workspace;

  function describeProof(input: BallotPreviewInput): string {
    return `${input.ballotMode} ${input.ballotType} ballot proof for ballot style ${input.ballotStyleId} and precinct ${input.precinctId} in election definition ${input.electionId}`;
  }

  async function renderProof(
    input: BallotPreviewInput
  ): Promise<Result<BallotPreviewPdf, BallotPreviewError>> {
    const electionInfo = loadInProgressElectionInfo(input);
    const { election, candidateOrderings } = assertDefined(
      store.electionDefinition.getElection(input.electionId)
    );
    const ballotStyle = find(
      election.ballotStyles,
      (style) => style.id === input.ballotStyleId
    );
    const languageCodes = electionInfo.languageCodes.filter(
      (electionLanguageCode) =>
        ballotStyle.languages?.includes(electionLanguageCode)
    );
    assert(languageCodes.length === 1);
    const ballotStrings = loadTranslatedStringsForBallot(
      store.electionDefinition,
      election,
      assertDefined(languageCodes[0])
    );
    if (ballotStrings.isErr()) return ballotStrings;
    const result = await renderBallotPreview({
      election,
      ballotStrings: ballotStrings.ok(),
      ballotTemplateId: store.electionDefinition.getBallotTemplateId(
        input.electionId
      ),
      getCandidateOrderings: ({ groupId }) =>
        assertDefined(candidateOrderings.get(groupId)),
      compact: store.electionDefinition.getBallotLayoutSettings(
        input.electionId
      ).compact,
      createRenderer: createPlaywrightRenderer,
      spec: input,
    });
    return result.isOk()
      ? ok({
          ...result.ok(),
          fileName: sanitizeFilenameForUsbDrive(result.ok().fileName),
        })
      : result;
  }

  function loadInProgressElectionInfo(input: ElectionInput): ElectionInfo {
    const electionInfo = store.electionDefinition.getElectionInfo();
    assert(
      electionInfo?.electionId === input.electionId,
      'Election definition not found'
    );
    return electionInfo;
  }

  function loadEditableElectionInfo(input: ElectionInput): ElectionInfo {
    const electionInfo = loadInProgressElectionInfo(input);
    assert(
      store.electionDefinition.isElectionEditable(input.electionId),
      'Election definition is finalized'
    );
    return electionInfo;
  }

  function isElectionPackageBuilding(electionId: ElectionId): boolean {
    return (
      store.electionDefinition.getElectionPackage(electionId)?.status ===
      'building'
    );
  }

  function findSystemLimitViolation(
    electionId: ElectionId
  ): SystemLimitViolation | undefined {
    if (
      store.electionDefinition.getSystemSettings(electionId)
        .disableSystemLimitChecks
    ) {
      return undefined;
    }
    const { election } = assertDefined(
      store.electionDefinition.getElection(electionId)
    );
    const result = validateElectionDefinitionAgainstSystemLimits({
      election,
      ballotHash: '',
    });
    return result.isErr() ? result.err() : undefined;
  }

  const methods = {
    getCurrentInProgressElection(): ElectionInfo | null {
      return store.electionDefinition.getElectionInfo() ?? null;
    },

    async createInProgressElection(): Promise<ElectionId> {
      const electionId = generateId();
      const { stateCode } = assertDefined(getMachineState());
      assert(
        store.getCurrentElectionId() === undefined,
        'Cannot create an election definition while an election is configured.'
      );
      assert(
        store.electionDefinition.getElectionInfo() === undefined,
        'An election definition already exists.'
      );
      store.electionDefinition.createInProgressElection(
        blankElectionInfo(electionId, stateCode),
        stateDefaultSystemSettings(stateCode),
        defaultBallotTemplate(stateCode)
      );
      await logger.logAsCurrentRole(LogEventId.ElectionDefinitionCreated, {
        message: `Created election definition ${electionId}.`,
        disposition: 'success',
      });
      return electionId;
    },

    async createInProgressElectionFromFile(input: {
      filePath: string;
    }): Promise<Result<ElectionId, ElectionImportError>> {
      if (!isImportableFilePath(input.filePath)) {
        const error = { type: 'file-not-on-usb-drive' } as const;
        await logger.logAsCurrentRole(LogEventId.ElectionDefinitionCreated, {
          message: `Error creating an election definition from ${input.filePath}: ${describeElectionImportError(error)}`,
          disposition: 'failure',
        });
        return err(error);
      }
      assert(
        store.getCurrentElectionId() === undefined,
        'Cannot create an election definition while an election is configured.'
      );
      assert(
        store.electionDefinition.getElectionInfo() === undefined,
        'An election definition already exists.'
      );
      const { stateCode, features } = assertDefined(getMachineState());
      const result = await createElectionDefinitionFromFile({
        store: store.electionDefinition,
        filePath: input.filePath,
        newId: generateId(),
        stateCode,
        stateFeatures: features,
      });
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionCreated,
        result.isOk()
          ? {
              message: `Created election definition ${result.ok()} from ${input.filePath}.`,
              disposition: 'success',
            }
          : {
              message: `Error creating an election definition from ${input.filePath}: ${describeElectionImportError(result.err())}`,
              disposition: 'failure',
            }
      );
      return result;
    },

    async deleteElection(input: ElectionInput): Promise<void> {
      loadInProgressElectionInfo(input);
      assert(
        !isElectionPackageBuilding(input.electionId),
        'Cannot discard an election definition while its election package is being built'
      );
      assert(
        store.getCurrentElectionId() === undefined,
        'Cannot discard an election definition while VxAdmin is configured'
      );
      store.electionDefinition.deleteInProgressElection();
      await clearElectionPackageFiles(store);
      await logger.logAsCurrentRole(LogEventId.ElectionDefinitionDiscarded, {
        message: `Discarded election definition ${input.electionId}.`,
        disposition: 'success',
      });
    },

    getElectionInfo(input: ElectionInput): ElectionInfo {
      return loadInProgressElectionInfo(input);
    },

    async updateElectionInfo(
      input: ElectionInfoUpdate
    ): Promise<Result<void, never>> {
      const electionInfoUpdate = unsafeParse(ElectionInfoUpdateSchema, input);
      assert(
        electionInfoUpdate.primaryType !== 'combined' ||
          assertDefined(getMachineState()).features.COMBINED_BALLOT_PRIMARIES,
        'Combined ballot primaries are not supported in this state.'
      );
      loadEditableElectionInfo(electionInfoUpdate);
      store.electionDefinition.updateInProgressElectionInfo(electionInfoUpdate);
      await logger.logAsCurrentRole(LogEventId.ElectionDefinitionInfoUpdated, {
        message: `Updated election info for election definition ${input.electionId}.`,
        disposition: 'success',
      });
      return ok();
    },

    async readImageFile(input: {
      filePath: string;
    }): Promise<Result<Buffer, ImageFileReadError>> {
      if (!isImportableFilePath(input.filePath)) {
        await logger.logAsCurrentRole(LogEventId.FileReadError, {
          message: `Error reading image file ${input.filePath}: not on the USB drive`,
          disposition: 'failure',
        });
        return err({ type: 'file-not-on-usb-drive' });
      }
      const result = await readFile(input.filePath, {
        maxSize: MAX_IMAGE_FILE_BYTES,
      });
      if (result.isOk()) {
        return ok(result.ok());
      }
      const error = result.err();
      await logger.logAsCurrentRole(LogEventId.FileReadError, {
        message: `Error reading image file ${input.filePath}: ${error.type}`,
        disposition: 'failure',
      });
      return err({
        type:
          error.type === 'FileExceedsMaxSize'
            ? 'file-too-large'
            : 'file-unreadable',
      });
    },

    getStateFeatures(input: ElectionInput): StateFeaturesConfig {
      loadInProgressElectionInfo(input);
      return assertDefined(getMachineState()).features;
    },

    listDistricts(input: ElectionInput): District[] {
      loadInProgressElectionInfo(input);
      return store.electionDefinition.listDistricts(input.electionId);
    },

    async updateDistricts(
      input: DistrictsUpdate
    ): Promise<Result<void, DuplicateDistrictError>> {
      loadEditableElectionInfo(input);
      const result = store.electionDefinition.updateDistricts(input);
      if (result.isErr()) {
        await logger.logAsCurrentRole(
          LogEventId.ElectionDefinitionDistrictsUpdated,
          {
            message: `Error updating districts for election definition ${input.electionId}: district ${result.err().districtId} has a duplicate name.`,
            disposition: 'failure',
          }
        );
        return result;
      }
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionDistrictsUpdated,
        {
          message: `Updated districts for election definition ${input.electionId}.`,
          disposition: 'success',
        }
      );
      return result;
    },

    listParties(input: ElectionInput): Party[] {
      loadInProgressElectionInfo(input);
      return store.electionDefinition.listParties(input.electionId);
    },

    async updateParties(
      input: PartiesUpdate
    ): Promise<Result<void, DuplicatePartyError>> {
      loadEditableElectionInfo(input);
      const result = store.electionDefinition.updateParties(input);
      if (result.isErr()) {
        await logger.logAsCurrentRole(
          LogEventId.ElectionDefinitionPartiesUpdated,
          {
            message: `Error updating parties for election definition ${input.electionId}: ${describePartyError(result.err())}.`,
            disposition: 'failure',
          }
        );
        return result;
      }
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionPartiesUpdated,
        {
          message: `Updated parties for election definition ${input.electionId}.`,
          disposition: 'success',
        }
      );
      return result;
    },

    listContests(input: ElectionInput): Contest[] {
      loadInProgressElectionInfo(input);
      const { election } = assertDefined(
        store.electionDefinition.getElection(input.electionId)
      );
      return [...election.contests];
    },

    async createContest(
      input: ContestCreate
    ): Promise<Result<void, DuplicateContestError>> {
      loadEditableElectionInfo(input);
      const result = store.electionDefinition.createContest(input);
      if (result.isErr()) {
        await logger.logAsCurrentRole(
          LogEventId.ElectionDefinitionContestCreated,
          {
            message: `Error creating contest ${input.newContest.id} in election definition ${input.electionId}: ${describeContestError(result.err(), input.newContest)}.`,
            disposition: 'failure',
          }
        );
        return result;
      }
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionContestCreated,
        {
          message: `Created contest ${input.newContest.id} in election definition ${input.electionId}.`,
          disposition: 'success',
        }
      );
      return result;
    },

    async updateContest(
      input: ContestUpdate
    ): Promise<Result<void, DuplicateContestError>> {
      loadEditableElectionInfo(input);
      const result = store.electionDefinition.updateContest(input);
      if (result.isErr()) {
        await logger.logAsCurrentRole(
          LogEventId.ElectionDefinitionContestUpdated,
          {
            message: `Error updating contest ${input.updatedContest.id} in election definition ${input.electionId}: ${describeContestError(result.err(), input.updatedContest)}.`,
            disposition: 'failure',
          }
        );
        return result;
      }
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionContestUpdated,
        {
          message: `Updated contest ${input.updatedContest.id} in election definition ${input.electionId}.`,
          disposition: 'success',
        }
      );
      return result;
    },

    async reorderContests(input: ContestsReorder): Promise<void> {
      loadEditableElectionInfo(input);
      store.electionDefinition.reorderContests({
        ...input,
        contestIds: input.contestIds.filter(
          (contestId) => contestId !== straightPartyContestId(input.electionId)
        ),
      });
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionContestsReordered,
        {
          message: `Reordered contests in election definition ${input.electionId}.`,
          disposition: 'success',
        }
      );
    },

    async deleteContest(input: ContestDelete): Promise<void> {
      loadEditableElectionInfo(input);
      store.electionDefinition.deleteContest(input);
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionContestDeleted,
        {
          message: `Deleted contest ${input.contestId} from election definition ${input.electionId}.`,
          disposition: 'success',
        }
      );
    },

    listPrecincts(input: ElectionInput): Precinct[] {
      loadInProgressElectionInfo(input);
      return store.electionDefinition.listPrecincts(input.electionId);
    },

    async createPrecinct(
      input: PrecinctCreate
    ): Promise<Result<void, DuplicatePrecinctError>> {
      loadEditableElectionInfo(input);
      const { features } = assertDefined(getMachineState());
      const result = store.electionDefinition.createPrecinct(
        input,
        features.EDIT_POLLING_PLACES
          ? pollingPlaceGenerateFromPrecinct({
              id: generateId(),
              precinct: input.newPrecinct,
              type: 'election_day',
            })
          : undefined
      );
      if (result.isErr()) {
        await logger.logAsCurrentRole(
          LogEventId.ElectionDefinitionPrecinctCreated,
          {
            message: `Error creating precinct ${input.newPrecinct.id} in election definition ${input.electionId}: ${describePrecinctError(result.err())}.`,
            disposition: 'failure',
          }
        );
        return result;
      }
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionPrecinctCreated,
        {
          message: `Created precinct ${input.newPrecinct.id} in election definition ${input.electionId}.`,
          disposition: 'success',
        }
      );
      return result;
    },

    async updatePrecinct(
      input: PrecinctUpdate
    ): Promise<Result<void, DuplicatePrecinctError>> {
      loadEditableElectionInfo(input);
      const result = store.electionDefinition.updatePrecinct(input);
      if (result.isErr()) {
        await logger.logAsCurrentRole(
          LogEventId.ElectionDefinitionPrecinctUpdated,
          {
            message: `Error updating precinct ${input.updatedPrecinct.id} in election definition ${input.electionId}: ${describePrecinctError(result.err())}.`,
            disposition: 'failure',
          }
        );
        return result;
      }
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionPrecinctUpdated,
        {
          message: `Updated precinct ${input.updatedPrecinct.id} in election definition ${input.electionId}.`,
          disposition: 'success',
        }
      );
      return result;
    },

    async deletePrecinct(input: PrecinctDelete): Promise<void> {
      loadEditableElectionInfo(input);
      store.electionDefinition.deletePrecinct(input);
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionPrecinctDeleted,
        {
          message: `Deleted precinct ${input.precinctId} from election definition ${input.electionId}.`,
          disposition: 'success',
        }
      );
    },

    getRegisteredVoterCounts(
      input: ElectionInput
    ): ElectionRegisteredVoterCountsByParty {
      loadInProgressElectionInfo(input);
      return store.electionDefinition.getRegisteredVoterCounts(
        input.electionId
      );
    },

    async updateRegisteredVoterCounts(
      input: RegisteredVoterCountsUpdate
    ): Promise<Result<void, RegisteredVoterCountsUpdateError>> {
      loadEditableElectionInfo(input);
      const result =
        store.electionDefinition.updateRegisteredVoterCounts(input);
      const precinctIds = input.precincts
        .map(({ precinctId }) => precinctId)
        .join(', ');
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionPrecinctUpdated,
        result.isOk()
          ? {
              message: `Updated registered voter counts for precincts ${precinctIds} in election definition ${input.electionId}.`,
              disposition: 'success',
            }
          : {
              message: `Error updating registered voter counts for precincts ${precinctIds} in election definition ${input.electionId}: registered voter counts include a party that is not in the election.`,
              disposition: 'failure',
            }
      );
      return result;
    },

    listPollingPlaces(input: ElectionInput): PollingPlace[] {
      loadInProgressElectionInfo(input);
      return store.electionDefinition.listPollingPlaces(input.electionId);
    },

    async setPollingPlace(
      input: PollingPlaceSet
    ): Promise<Result<void, SetPollingPlaceError>> {
      loadEditableElectionInfo(input);
      const result = store.electionDefinition.setPollingPlace(input);
      if (result.isErr()) {
        await logger.logAsCurrentRole(
          LogEventId.ElectionDefinitionPollingPlaceSaved,
          {
            message: `Error saving polling place ${input.place.id} in election definition ${input.electionId}: ${describePollingPlaceError(result.err())}.`,
            disposition: 'failure',
          }
        );
        return result;
      }
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionPollingPlaceSaved,
        {
          message: `Saved polling place ${input.place.id} in election definition ${input.electionId}.`,
          disposition: 'success',
        }
      );
      return result;
    },

    async deletePollingPlace(input: PollingPlaceDelete): Promise<void> {
      loadEditableElectionInfo(input);
      store.electionDefinition.deletePollingPlace(input);
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionPollingPlaceDeleted,
        {
          message: `Deleted polling place ${input.id} from election definition ${input.electionId}.`,
          disposition: 'success',
        }
      );
    },

    listBallotStyles(input: ElectionInput): BallotStyle[] {
      loadInProgressElectionInfo(input);
      return store.electionDefinition.listBallotStyles(input.electionId);
    },

    getBallotLayoutSettings(input: ElectionInput): BallotLayoutSettings {
      loadInProgressElectionInfo(input);
      return store.electionDefinition.getBallotLayoutSettings(input.electionId);
    },

    async updateBallotLayoutSettings(
      input: BallotLayoutSettingsUpdate
    ): Promise<void> {
      loadEditableElectionInfo(input);
      const paperSize = unsafeParse(HmpbBallotPaperSizeSchema, input.paperSize);
      const compact = unsafeParse(z.boolean(), input.compact);
      store.electionDefinition.updateBallotLayoutSettings({
        electionId: input.electionId,
        paperSize,
        compact,
      });
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionBallotLayoutSettingsUpdated,
        {
          message: `Updated ballot layout settings in election definition ${input.electionId}: paper size ${paperSize}, ${compact ? 'compact' : 'default'} density.`,
          disposition: 'success',
        }
      );
    },

    async getBallotPreviewPdf(
      input: BallotPreviewInput
    ): Promise<Result<BallotPreviewPdf, BallotPreviewError>> {
      const result = await renderProof(input);
      await logger.logAsCurrentRole(
        LogEventId.ElectionDefinitionBallotProofViewed,
        result.isOk()
          ? {
              message: `Viewed ${describeProof(input)}.`,
              disposition: 'success',
            }
          : {
              message: `Error rendering ${describeProof(input)}: ${result.err().error}`,
              disposition: 'failure',
            }
      );
      return result;
    },

    async printBallotPreviewPdf(input: BallotPreviewInput): Promise<void> {
      try {
        const result = await renderProof(input);
        assert(result.isOk(), 'Ballot proof could not be rendered');
        await printer.print({
          data: result.ok().pdfData,
          size: store.electionDefinition.getBallotLayoutSettings(
            input.electionId
          ).paperSize,
          sides: PrintSides.TwoSidedLongEdge,
        });
        await logger.logAsCurrentRole(
          LogEventId.ElectionDefinitionBallotProofPrinted,
          {
            message: `Printed ${describeProof(input)}.`,
            disposition: 'success',
          }
        );
      } catch (error) {
        assert(error instanceof Error);
        await logger.logAsCurrentRole(
          LogEventId.ElectionDefinitionBallotProofPrinted,
          {
            message: `Error printing ${describeProof(input)}: ${error.message}`,
            disposition: 'failure',
          }
        );
      }
    },

    async saveBallotPreviewPdf(
      input: BallotPreviewInput & { filename: string }
    ): Promise<ExportDataResult> {
      const filename = sanitizeFilenameForUsbDrive(input.filename);
      const result = await renderProof(input);
      assert(result.isOk(), 'Ballot proof could not be rendered');
      const exportResult = await buildExporter(usbDrive).exportDataToUsbDrive(
        '',
        filename,
        result.ok().pdfData
      );
      await logger.logAsCurrentRole(LogEventId.FileSaved, {
        disposition: exportResult.isOk() ? 'success' : 'failure',
        message: `${
          exportResult.isOk() ? 'Saved' : 'Failed to save'
        } ${describeProof(input)} to ${filename} on the USB drive.`,
        path: filename,
      });
      return exportResult;
    },

    getElectionPackageRenderingStatus(
      input: ElectionInput
    ): ElectionPackageRenderingStatus | null {
      loadInProgressElectionInfo(input);
      const electionPackage = store.electionDefinition.getElectionPackage(
        input.electionId
      );
      if (electionPackage?.status !== 'succeeded') {
        return electionPackage ?? null;
      }
      const filesPath = store.getElectionDefinitionFilesPath();
      return {
        ...electionPackage,
        ballotFilesAvailable: [
          electionPackage.officialBallotsPath,
          electionPackage.testBallotsPath,
        ].every(
          (ballotsPath) =>
            ballotsPath === undefined ||
            existsSync(join(filesPath, ballotsPath))
        ),
      };
    },

    getFinalizeBlocker(input: ElectionInput): FinalizeBlocker | null {
      const electionInfo = loadInProgressElectionInfo(input);
      return (
        getFinalizeBlocker({
          appName: 'VxAdmin',
          features: assertDefined(getMachineState()).features,
          electionType: electionInfo.type,
          primaryType: electionInfo.primaryType,
          parties: store.electionDefinition.listParties(input.electionId),
          ballotStyles: store.electionDefinition.listBallotStyles(
            input.electionId
          ),
          contests: methods.listContests(input),
          precincts: store.electionDefinition.listPrecincts(input.electionId),
          registeredVoterCounts:
            store.electionDefinition.getRegisteredVoterCounts(input.electionId),
          pollingPlaces: store.electionDefinition.listPollingPlaces(
            input.electionId
          ),
          systemLimitViolation: findSystemLimitViolation(input.electionId),
        }) ?? null
      );
    },

    async finalizeElection(input: ElectionInput): Promise<void> {
      const electionInfo = loadEditableElectionInfo(input);
      assert(
        electionInfo.title !== '' && electionInfo.jurisdictionName !== '',
        'Election info is incomplete'
      );
      const { features } = assertDefined(getMachineState());
      const precincts = store.electionDefinition.listPrecincts(
        input.electionId
      );
      assert(
        store.electionDefinition.listBallotStyles(input.electionId).length > 0,
        'Election definition has no ballot styles'
      );
      const registeredVoterCounts =
        store.electionDefinition.getRegisteredVoterCounts(input.electionId);
      assert(
        !hasPartialRegisteredVoterCounts(precincts, registeredVoterCounts),
        'Registered voter counts must be provided for all precincts and splits or none'
      );
      const { election } = assertDefined(
        store.electionDefinition.getElection(input.electionId)
      );
      validateRegisteredVoterCountBreakdowns(election, registeredVoterCounts);
      if (
        features.EDIT_POLLING_PLACES &&
        !features.OMIT_ABSENTEE_POLLING_PLACES
      ) {
        assert(
          getPrecinctsWithoutAbsenteePollingPlace(
            precincts,
            store.electionDefinition.listPollingPlaces(input.electionId)
          ).length === 0,
          'Absentee polling places must cover every precinct for central scanning'
        );
      }
      if (features.STRAIGHT_PARTY_VOTING && electionInfo.type === 'general') {
        assert(
          election.contests.some(
            (contest) => contest.type === 'straight-party'
          ),
          'A straight party contest needs a district that covers every precinct'
        );
      }
      assert(
        findSystemLimitViolation(input.electionId) === undefined,
        'Election definition exceeds system limits'
      );
      assert(
        store.getCurrentElectionId() === undefined,
        'Cannot finalize an election definition while VxAdmin is configured'
      );
      store.electionDefinition.finalizeElection(input.electionId);
      await logger.logAsCurrentRole(LogEventId.ElectionDefinitionFinalized, {
        message: `Finalized election definition ${input.electionId}; rendering its ballots, building its election package and configuring VxAdmin with it.`,
        disposition: 'success',
      });
      void buildElectionPackage({
        store,
        logger,
        electionId: input.electionId,
      });
    },

    async saveElectionPackageBallots(
      input: ElectionInput & {
        ballotMode: 'official' | 'test';
        filename: string;
      }
    ): Promise<ExportDataResult> {
      loadInProgressElectionInfo(input);
      const electionPackage = store.electionDefinition.getElectionPackage(
        input.electionId
      );
      assert(
        electionPackage?.status === 'succeeded',
        'Election package has not been built'
      );
      const ballotsPath = assertDefined(
        input.ballotMode === 'official'
          ? electionPackage.officialBallotsPath
          : electionPackage.testBallotsPath,
        `Election package has no ${input.ballotMode} ballots`
      );
      const filename = sanitizeFilenameForUsbDrive(input.filename);
      const ballotsFilePath = join(
        store.getElectionDefinitionFilesPath(),
        ballotsPath
      );
      const exportResult = await buildExporter(usbDrive).exportDataToUsbDrive(
        '',
        filename,
        (async function* readBallotsFile() {
          yield* createReadStream(ballotsFilePath);
        })()
      );
      await logger.logAsCurrentRole(LogEventId.FileSaved, {
        disposition: exportResult.isOk() ? 'success' : 'failure',
        message: `${
          exportResult.isOk() ? 'Saved' : 'Failed to save'
        } ${input.ballotMode} ballots for election definition ${input.electionId} to ${filename} on the USB drive.`,
        path: filename,
      });
      return exportResult;
    },

    getTranslations(
      input: ElectionInput & { languageCode: NonEnglishLanguageCode }
    ): TranslatedString[] {
      loadInProgressElectionInfo(input);
      const { election } = assertDefined(
        store.electionDefinition.getElection(input.electionId)
      );
      return Object.values(
        loadStringsAndTranslations(
          store.electionDefinition,
          election,
          input.languageCode
        )
      ).flat();
    },

    async saveTranslationsFile(
      input: ElectionInput & {
        languageCode: NonEnglishLanguageCode;
        filename: string;
      }
    ): Promise<ExportDataResult> {
      loadInProgressElectionInfo(input);
      const filename = sanitizeFilenameForUsbDrive(input.filename);
      const result = await exportTranslations(
        store.electionDefinition,
        input.electionId,
        usbDrive,
        input.languageCode,
        filename
      );
      await logger.logAsCurrentRole(
        LogEventId.TranslationsFileSaved,
        result.isOk()
          ? {
              message: `Saved ${input.languageCode} translations file for election definition ${input.electionId}.`,
              disposition: 'success',
              path: filename,
            }
          : {
              message: `Error saving ${input.languageCode} translations file for election definition ${input.electionId}: ${result.err().type}`,
              disposition: 'failure',
              path: filename,
            }
      );
      return result;
    },

    async loadTranslationsFile(
      input: ElectionInput & {
        languageCode: NonEnglishLanguageCode;
        filePath: string;
      }
    ): Promise<TranslationsImportResult> {
      loadEditableElectionInfo(input);
      const result: TranslationsImportResult = isImportableFilePath(
        input.filePath
      )
        ? await importTranslations(
            store.electionDefinition,
            input.electionId,
            input.filePath,
            input.languageCode
          )
        : err({ type: 'file-not-on-usb-drive' });
      await logger.logAsCurrentRole(
        LogEventId.TranslationsFileLoaded,
        result.isOk()
          ? {
              disposition: 'success',
              message: `Loaded ${input.languageCode} translations file for election definition ${input.electionId}.`,
            }
          : {
              disposition: 'failure',
              message: `Error loading ${input.languageCode} translations file for election definition ${input.electionId}: ${result.err().type}`,
            }
      );
      return result;
    },

    getAudioStrings(
      input: ElectionInput & { languageCode: LanguageCode }
    ): AudioString[] {
      loadInProgressElectionInfo(input);
      const { election } = assertDefined(
        store.electionDefinition.getElection(input.electionId)
      );
      return loadStringsAndAudio(
        store.electionDefinition,
        election,
        input.languageCode
      );
    },

    getAudioClip(
      input: ElectionInput & { languageCode: LanguageCode; key: string }
    ): Buffer | undefined {
      loadInProgressElectionInfo(input);
      return store.electionDefinition.getAudioClipData(
        input.electionId,
        input.languageCode,
        input.key
      );
    },

    async saveAudioFiles(
      input: ElectionInput & {
        languageCode: LanguageCode;
        filename: string;
      }
    ): Promise<ExportDataResult> {
      loadInProgressElectionInfo(input);
      const filename = sanitizeFilenameForUsbDrive(input.filename);
      const result = await exportAudioFiles(
        store.electionDefinition,
        input.electionId,
        usbDrive,
        input.languageCode,
        filename
      );
      await logger.logAsCurrentRole(
        LogEventId.AudioFilesSaved,
        result.isOk()
          ? {
              message: `Saved ${input.languageCode} audio files for election definition ${input.electionId}.`,
              disposition: 'success',
              path: filename,
            }
          : {
              message: `Error saving ${input.languageCode} audio files for election definition ${input.electionId}: ${result.err().type}`,
              disposition: 'failure',
              path: filename,
            }
      );
      return result;
    },

    async loadAudioFiles(
      input: ElectionInput & {
        languageCode: LanguageCode;
        filePath: string;
      }
    ): Promise<AudioImportResult> {
      loadEditableElectionInfo(input);
      const result: AudioImportResult = isImportableFilePath(input.filePath)
        ? await importAudioFiles(
            store.electionDefinition,
            input.electionId,
            input.filePath,
            input.languageCode
          )
        : err({ type: 'file-not-on-usb-drive' });
      await logger.logAsCurrentRole(
        LogEventId.AudioFilesLoaded,
        result.isOk()
          ? {
              disposition: 'success',
              message: `Loaded ${input.languageCode} audio files for election definition ${input.electionId}.`,
            }
          : {
              disposition: 'failure',
              message: `Error loading ${input.languageCode} audio files for election definition ${input.electionId}: ${result.err().type}`,
            }
      );
      return result;
    },
  } as const;

  return methods satisfies ElectionDefinitionMethods;
}

/**
 * Builds the API for defining an election on VxAdmin, available only to system
 * administrators when election definition is enabled.
 */
// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export function buildElectionDefinitionApi({
  auth,
  workspace,
  logger,
  usbDrive,
  printer,
}: {
  auth: DippedSmartCardAuthApi;
  workspace: Workspace;
  logger: Logger;
  usbDrive: UsbDrive;
  printer: Printer;
}) {
  return grout.createApi(
    createElectionDefinitionApiMethods({
      workspace,
      logger,
      usbDrive,
      printer,
    }),
    { before: [() => requireElectionDefinitionAccess({ auth, workspace })] }
  );
}

/**
 * A type to be used by the frontend to create an election definition API client
 */
export type ElectionDefinitionApi = ReturnType<
  typeof buildElectionDefinitionApi
>;
