import type { Result } from '@votingworks/basics';
import type {
  BallotLayoutError,
  BallotPreviewPdf,
  BallotPreviewSpec,
} from '@votingworks/hmpb';
import type {
  BallotStyle,
  Contest,
  District,
  ElectionId,
  ElectionRegisteredVoterCountsByParty,
  NonEnglishLanguageCode,
  Party,
  PollingPlace,
  Precinct,
} from '@votingworks/types';
import type {
  DuplicateContestError,
  DuplicateDistrictError,
  DuplicateElectionError,
  DuplicatePartyError,
  DuplicatePrecinctError,
  RegisteredVoterCountsUpdateError,
  SetPollingPlaceError,
} from './error_types.ts';
import type { FinalizeBlocker } from './finalize_blocker.ts';
import type { StateFeaturesConfig } from './state_features.ts';
import type {
  BallotLayoutSettings,
  BallotLayoutSettingsUpdate,
  ContestCreate,
  ContestDelete,
  ContestsReorder,
  ContestUpdate,
  DistrictsUpdate,
  ElectionInfo,
  ElectionInfoUpdate,
  PartiesUpdate,
  PollingPlaceDelete,
  PollingPlaceSet,
  PrecinctCreate,
  PrecinctDelete,
  PrecinctUpdate,
  RegisteredVoterCountsUpdate,
} from './types.ts';

type MaybePromise<T> = T | Promise<T>;

export interface ElectionInput {
  electionId: ElectionId;
}

export interface MissingTranslationError {
  error: 'missingTranslation';
  languageCode: NonEnglishLanguageCode;
}

export type BallotPreviewError = BallotLayoutError | MissingTranslationError;

/** API methods needed for election definition CRUD and shared UI. */
export interface ElectionDefinitionMethods {
  getElectionInfo(input: ElectionInput): MaybePromise<ElectionInfo>;
  updateElectionInfo(
    input: ElectionInfoUpdate
  ): MaybePromise<Result<void, DuplicateElectionError>>;
  getStateFeatures(input: ElectionInput): MaybePromise<StateFeaturesConfig>;
  deleteElection(input: ElectionInput): MaybePromise<void>;
  listDistricts(input: ElectionInput): MaybePromise<readonly District[]>;
  updateDistricts(
    input: DistrictsUpdate
  ): MaybePromise<Result<void, DuplicateDistrictError>>;
  listParties(input: ElectionInput): MaybePromise<readonly Party[]>;
  updateParties(
    input: PartiesUpdate
  ): MaybePromise<Result<void, DuplicatePartyError>>;
  listContests(input: ElectionInput): MaybePromise<readonly Contest[]>;
  createContest(
    input: ContestCreate
  ): MaybePromise<Result<void, DuplicateContestError>>;
  updateContest(
    input: ContestUpdate
  ): MaybePromise<Result<void, DuplicateContestError>>;
  reorderContests(input: ContestsReorder): MaybePromise<void>;
  deleteContest(input: ContestDelete): MaybePromise<void>;
  listPrecincts(input: ElectionInput): MaybePromise<readonly Precinct[]>;
  createPrecinct(
    input: PrecinctCreate
  ): MaybePromise<Result<void, DuplicatePrecinctError>>;
  updatePrecinct(
    input: PrecinctUpdate
  ): MaybePromise<Result<void, DuplicatePrecinctError>>;
  deletePrecinct(input: PrecinctDelete): MaybePromise<void>;
  getRegisteredVoterCounts(
    input: ElectionInput
  ): MaybePromise<ElectionRegisteredVoterCountsByParty>;
  updateRegisteredVoterCounts(
    input: RegisteredVoterCountsUpdate
  ): MaybePromise<Result<void, RegisteredVoterCountsUpdateError>>;
  listPollingPlaces(
    input: ElectionInput
  ): MaybePromise<readonly PollingPlace[]>;
  setPollingPlace(
    input: PollingPlaceSet
  ): MaybePromise<Result<void, SetPollingPlaceError>>;
  deletePollingPlace(input: PollingPlaceDelete): MaybePromise<void>;
  listBallotStyles(input: ElectionInput): MaybePromise<readonly BallotStyle[]>;
  getBallotLayoutSettings(
    input: ElectionInput
  ): MaybePromise<BallotLayoutSettings>;
  updateBallotLayoutSettings(
    input: BallotLayoutSettingsUpdate
  ): MaybePromise<void>;
  getBallotPreviewPdf(
    input: ElectionInput & BallotPreviewSpec
  ): MaybePromise<Result<BallotPreviewPdf, BallotPreviewError>>;
  getFinalizeBlocker(
    input: ElectionInput
  ): MaybePromise<FinalizeBlocker | null>;
}
