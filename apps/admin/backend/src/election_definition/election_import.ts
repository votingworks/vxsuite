import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import {
  type ElectionPackageError,
  readElectionPackageFromFile,
} from '@votingworks/backend';
import {
  assertDefined,
  err,
  find,
  ok,
  type Result,
  throwIllegalValue,
} from '@votingworks/basics';
import {
  defaultBallotTemplate,
  type ElectionInfoUpdate,
  prepareElectionForEditing,
  splitCandidateNames,
  type StateCode,
  type StateFeaturesConfig,
  stateDefaultSystemSettings,
} from '@votingworks/election-definition-backend';
import {
  type Election,
  type ElectionId,
  hasSplits,
  isCombinedBallotPrimary,
  LanguageCode,
  safeParseElectionAnyVersion,
  type SystemSettings,
} from '@votingworks/types';
import type { BallotTemplateId } from '@votingworks/hmpb';
import type { ElectionDefinitionStore } from './store.js';

/** Why an election file could not be cloned into a new election definition. */
export type ElectionImportError =
  | { type: 'invalid-package'; error: ElectionPackageError }
  | { type: 'invalid-election-file' }
  | { type: 'unsupported-election'; message: string }
  | { type: 'invalid-election'; message: string };

/** Describes an election import error for the log. */
export function describeElectionImportError(
  error: ElectionImportError
): string {
  switch (error.type) {
    case 'invalid-package':
      return `invalid election package (${error.error.type})`;
    case 'invalid-election-file':
      return 'invalid election definition file';
    case 'unsupported-election':
    case 'invalid-election':
      return error.message;
    default: {
      return throwIllegalValue(error, 'type');
    }
  }
}

async function readElectionFile(
  filePath: string,
  stateCode: StateCode
): Promise<
  Result<
    { election: Election; systemSettings: SystemSettings },
    ElectionImportError
  >
> {
  switch (extname(filePath).toLowerCase()) {
    case '.zip': {
      const result = await readElectionPackageFromFile(filePath);
      if (result.isErr()) {
        return err({ type: 'invalid-package', error: result.err() });
      }
      const { electionDefinition, systemSettings } =
        result.ok().electionPackage;
      return ok({ election: electionDefinition.election, systemSettings });
    }
    case '.json': {
      const result = safeParseElectionAnyVersion(await readFile(filePath));
      if (result.isErr()) {
        return err({ type: 'invalid-election-file' });
      }
      return ok({
        election: result.ok(),
        systemSettings: stateDefaultSystemSettings(stateCode),
      });
    }
    default:
      throw new Error(
        `Only election package (.zip) and election (.json) files can be cloned, not ${filePath}`
      );
  }
}

function findUnsupportedContent(election: Election): string | undefined {
  const districtIds = new Set(
    election.districts.map((district) => district.id)
  );
  for (const precinct of election.precincts) {
    const precinctDistrictIds = hasSplits(precinct)
      ? precinct.splits.flatMap((split) => split.districtIds)
      : precinct.districtIds;
    if (!precinctDistrictIds.every((id) => districtIds.has(id))) {
      return `Precinct "${precinct.name}" is in a district that isn't in the election.`;
    }
  }
  for (const place of assertDefined(election.pollingPlaces)) {
    if (Object.values(place.precincts).some((p) => p.type !== 'whole')) {
      return `Polling place "${place.name}" covers only part of a precinct, which VxAdmin doesn't support yet.`;
    }
  }
  return undefined;
}

function writeImportedElection(
  store: ElectionDefinitionStore,
  election: Election,
  isMiCombinedBallotPrimary: boolean,
  systemSettings: SystemSettings,
  ballotTemplateId: BallotTemplateId
): Result<void, string> {
  const unsupportedContent = findUnsupportedContent(election);
  if (unsupportedContent) {
    return err(unsupportedContent);
  }
  const electionId = election.id;
  const electionInfo: ElectionInfoUpdate = {
    electionId,
    type: election.type,
    isMiCombinedBallotPrimary,
    date: election.date,
    title: election.title,
    state: election.state,
    jurisdictionName: election.jurisdiction.name,
    seal: election.seal,
    signatureImage: election.signature?.image,
    signatureCaption: election.signature?.caption,
    languageCodes: [LanguageCode.ENGLISH],
  };
  store.createInProgressElection(
    electionInfo,
    systemSettings,
    ballotTemplateId
  );

  const writes: Array<() => string | undefined> = [
    () => {
      const result = store.updateDistricts({
        electionId,
        newDistricts: [...election.districts],
      });
      if (result.isOk()) return undefined;
      const district = find(
        election.districts,
        (d) => d.id === result.err().districtId
      );
      return `The election has more than one district named "${district.name}".`;
    },
    () => {
      const result = store.updateParties({
        electionId,
        newParties: [...election.parties],
      });
      if (result.isOk()) return undefined;
      const { code, partyId } = result.err();
      const party = find(election.parties, (p) => p.id === partyId);
      switch (code) {
        case 'duplicate-name':
          return `The election has more than one party named "${party.name}".`;
        case 'duplicate-full-name':
          return `The election has more than one party with the full name "${party.fullName}".`;
        case 'duplicate-abbrev':
          return `The election has more than one party with the abbreviation "${party.abbrev}".`;
        /* @coverage-exclude: only removing a party can make two contests
           the same, and cloning only adds parties */
        case 'duplicate-contest':
          throw new Error('Adding parties cannot make two contests the same');
        default: {
          return throwIllegalValue(code);
        }
      }
    },
    ...election.precincts.map((newPrecinct) => () => {
      const result = store.createPrecinct({ electionId, newPrecinct });
      if (result.isOk()) return undefined;
      const error = result.err();
      switch (error) {
        case 'duplicate-precinct-name':
          return `The election has more than one precinct named "${newPrecinct.name}".`;
        case 'duplicate-split-name':
          return `Precinct "${newPrecinct.name}" has more than one split with the same name.`;
        case 'duplicate-split-districts':
          return `Precinct "${newPrecinct.name}" has more than one split with the same districts.`;
        default: {
          return throwIllegalValue(error);
        }
      }
    }),
    ...election.contests.map((newContest) => () => {
      if (newContest.type === 'straight-party') {
        store.createStraightPartyContest(electionId, newContest);
        return undefined;
      }
      const result = store.createContest({ electionId, newContest });
      if (result.isOk()) return undefined;
      const error = result.err();
      switch (error) {
        case 'duplicate-contest':
          return `The election has more than one contest titled "${newContest.title}" in the same district.`;
        case 'duplicate-candidate':
          return `Contest "${newContest.title}" has more than one candidate with the same name.`;
        case 'duplicate-option':
          return `Ballot measure "${newContest.title}" has more than one option with the same label.`;
        default: {
          return throwIllegalValue(error);
        }
      }
    }),
    ...assertDefined(election.pollingPlaces).map((place) => () => {
      const result = store.setPollingPlace({ electionId, place });
      if (result.isOk()) return undefined;
      const error = result.err();
      switch (error) {
        case 'duplicate-name':
          return `The election has more than one polling place named "${place.name}".`;
        case 'invalid-precinct':
          return `Polling place "${place.name}" includes a precinct that isn't in the election.`;
        default: {
          return throwIllegalValue(error);
        }
      }
    }),
  ];
  for (const write of writes) {
    const message = write();
    if (message !== undefined) {
      store.deleteInProgressElection();
      return err(message);
    }
  }
  store.updateBallotLayoutSettings({
    electionId,
    paperSize: election.ballotLayout.paperSize,
    compact: false,
  });
  return ok();
}

/**
 * Creates a new election definition from an election package or election
 * file, with new IDs.
 */
export async function createElectionDefinitionFromFile({
  store,
  filePath,
  newId,
  stateCode,
  stateFeatures,
}: {
  store: ElectionDefinitionStore;
  filePath: string;
  newId: ElectionId;
  stateCode: StateCode;
  stateFeatures: StateFeaturesConfig;
}): Promise<Result<ElectionId, ElectionImportError>> {
  const fileResult = await readElectionFile(filePath, stateCode);
  if (fileResult.isErr()) return fileResult;
  const { election: sourceElection, systemSettings } = fileResult.ok();

  const isMiCombinedBallotPrimary = isCombinedBallotPrimary(sourceElection);
  if (isMiCombinedBallotPrimary && !stateFeatures.COMBINED_BALLOT_PRIMARIES) {
    return err({
      type: 'unsupported-election',
      message: 'Combined ballot primaries are not supported in this state.',
    });
  }

  const election = prepareElectionForEditing({
    election: {
      ...sourceElection,
      contests: sourceElection.contests.filter(
        (contest) => contest.type !== 'straight-party'
      ),
    },
    newId,
    stateFeatures,
  });
  const writeResult = writeImportedElection(
    store,
    election,
    isMiCombinedBallotPrimary,
    systemSettings,
    defaultBallotTemplate(stateCode)
  );
  if (writeResult.isErr()) {
    return err({ type: 'invalid-election', message: writeResult.err() });
  }
  return ok(newId);
}

/**
 * Adds the election VxAdmin was configured with to the election definition
 * store, read-only and with its own IDs, so it can be viewed.
 */
export function importConfiguredElection({
  store,
  election,
  systemSettings,
  stateCode,
}: {
  store: ElectionDefinitionStore;
  election: Election;
  systemSettings: SystemSettings;
  stateCode: StateCode;
}): Result<void, string> {
  const writeResult = writeImportedElection(
    store,
    { ...election, contests: splitCandidateNames(election.contests) },
    isCombinedBallotPrimary(election),
    systemSettings,
    defaultBallotTemplate(stateCode)
  );
  if (writeResult.isErr()) {
    return writeResult;
  }
  store.markElectionLoaded(election.id);
  return ok();
}
