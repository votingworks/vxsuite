import type { DistrictId, PartyId } from '@votingworks/types';

export type DuplicateElectionError = 'duplicate-title-and-date';

export type DuplicateDistrictErrorCode = 'duplicate-name';

export interface DuplicateDistrictError {
  code: DuplicateDistrictErrorCode;
  districtId: DistrictId;
}

export type DuplicatePrecinctError =
  | 'duplicate-precinct-name'
  | 'duplicate-split-name'
  | 'duplicate-split-districts'
  | 'invalid-registered-voter-count-party';

export type RegisteredVoterCountsUpdateError =
  'invalid-registered-voter-count-party';

export type SetPollingPlaceError = 'duplicate-name' | 'invalid-precinct';

export type DuplicatePartyErrorCode =
  | 'duplicate-name'
  | 'duplicate-full-name'
  | 'duplicate-abbrev'
  | 'duplicate-contest';

export interface DuplicatePartyError {
  code: DuplicatePartyErrorCode;
  partyId: PartyId;
}

export type DuplicateContestError =
  | 'duplicate-contest'
  | 'duplicate-candidate'
  | 'duplicate-option';
