import { MAX_ELECTION_DEFINITION_SIZE, readFile } from '@votingworks/fs';
import { extname } from 'node:path';
import {
  type ElectionPackageError,
  readElectionPackageFromFile,
} from '@votingworks/backend';
import {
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
  isCombinedBallotPrimary,
  LanguageCode,
  safeParseElectionAnyVersion,
  type SystemSettings,
} from '@votingworks/types';
import type { FileNotOnUsbDriveError } from '@votingworks/utils';
import type { BallotTemplateId } from '@votingworks/hmpb';
import type { ElectionDefinitionStore, ElectionWriteError } from './store.ts';

/** Why an election definition could not be created from an election file. */
export type ElectionImportError =
  | FileNotOnUsbDriveError
  | { type: 'invalid-package'; error: ElectionPackageError }
  | { type: 'invalid-election-file' }
  | { type: 'unsupported-election'; message: string }
  | { type: 'invalid-election'; message: string };

/** Describes an election import error for the log. */
export function describeElectionImportError(
  error: ElectionImportError
): string {
  switch (error.type) {
    case 'file-not-on-usb-drive':
      return 'file is not on the USB drive';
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
      const readResult = await readFile(filePath, {
        maxSize: MAX_ELECTION_DEFINITION_SIZE,
      });
      if (readResult.isErr()) {
        return err({ type: 'invalid-election-file' });
      }
      const parseResult = safeParseElectionAnyVersion(readResult.ok());
      if (parseResult.isErr()) {
        return err({ type: 'invalid-election-file' });
      }
      return ok({
        election: parseResult.ok(),
        systemSettings: stateDefaultSystemSettings(stateCode),
      });
    }
    default:
      throw new Error(
        `Only election package (.zip) and election (.json) files can be used to create an election, not ${filePath}`
      );
  }
}

function findUnsupportedContent(election: Election): string | undefined {
  for (const place of election.pollingPlaces) {
    if (Object.values(place.precincts).some((p) => p.type !== 'whole')) {
      return `Polling place "${place.name}" covers only part of a precinct, which VxAdmin doesn't support yet.`;
    }
  }
  return undefined;
}

function describeElectionWriteError(
  election: Election,
  error: ElectionWriteError
): string {
  switch (error.type) {
    case 'district': {
      const district = find(
        election.districts,
        (d) => d.id === error.error.districtId
      );
      return `The election has more than one district named "${district.name}".`;
    }
    case 'party': {
      const { code, partyId } = error.error;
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
    }
    case 'precinct': {
      const precinct = find(
        election.precincts,
        (p) => p.id === error.precinctId
      );
      const code = error.error;
      switch (code) {
        case 'duplicate-precinct-name':
          return `The election has more than one precinct named "${precinct.name}".`;
        case 'duplicate-split-name':
          return `Precinct "${precinct.name}" has more than one split with the same name.`;
        case 'duplicate-split-districts':
          return `Precinct "${precinct.name}" has more than one split with the same districts.`;
        /* @coverage-exclude: cloning doesn't copy registered voter counts */
        case 'invalid-registered-voter-count-party':
          throw new Error('Cloned precincts have no registered voter counts');
        default: {
          return throwIllegalValue(code);
        }
      }
    }
    case 'contest': {
      const contest = find(election.contests, (c) => c.id === error.contestId);
      const code = error.error;
      switch (code) {
        case 'duplicate-contest':
          return `The election has more than one contest titled "${contest.title}" in the same district.`;
        case 'duplicate-candidate':
          return `Contest "${contest.title}" has more than one candidate with the same name.`;
        case 'duplicate-option':
          return `Ballot measure "${contest.title}" has more than one option with the same label.`;
        default: {
          return throwIllegalValue(code);
        }
      }
    }
    case 'polling-place': {
      const place = find(
        election.pollingPlaces,
        (p) => p.id === error.pollingPlaceId
      );
      const code = error.error;
      switch (code) {
        case 'duplicate-name':
          return `The election has more than one polling place named "${place.name}".`;
        /* @coverage-exclude: election validation rejects polling places with
           precincts that aren't in the election */
        case 'invalid-precinct':
          throw new Error('Polling place includes an unknown precinct');
        default: {
          return throwIllegalValue(code);
        }
      }
    }
    default: {
      return throwIllegalValue(error, 'type');
    }
  }
}

function writeImportedElection({
  store,
  election,
  isMiCombinedBallotPrimary,
  systemSettings,
  ballotTemplateId,
  loadedFromConfiguredElection,
}: {
  store: ElectionDefinitionStore;
  election: Election;
  isMiCombinedBallotPrimary: boolean;
  systemSettings: SystemSettings;
  ballotTemplateId: BallotTemplateId;
  loadedFromConfiguredElection: boolean;
}): Result<void, string> {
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
  const result = store.createInProgressElectionFromElection({
    electionInfo,
    election,
    systemSettings,
    ballotTemplateId,
    loadedFromConfiguredElection,
  });
  if (result.isErr()) {
    return err(describeElectionWriteError(election, result.err()));
  }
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
  const writeResult = writeImportedElection({
    store,
    election,
    isMiCombinedBallotPrimary,
    systemSettings,
    ballotTemplateId: defaultBallotTemplate(stateCode),
    loadedFromConfiguredElection: false,
  });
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
  return writeImportedElection({
    store,
    election: {
      ...election,
      contests: splitCandidateNames(election.contests),
    },
    isMiCombinedBallotPrimary: isCombinedBallotPrimary(election),
    systemSettings,
    ballotTemplateId: defaultBallotTemplate(stateCode),
    loadedFromConfiguredElection: true,
  });
}
