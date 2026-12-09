import {
  hasSplits,
  isPrecinctCount,
  isSplitCounts,
  type Party,
  type Precinct,
  type PrecinctRegisteredVoterCountByPartyEntry,
} from '@votingworks/types';

/**
 * Whether every party named in a precinct's registered voter counts is in the
 * election.
 */
export function hasOnlyElectionParties(
  registeredVoterCounts: PrecinctRegisteredVoterCountByPartyEntry,
  parties: readonly Party[]
): boolean {
  const partyIds = new Set(parties.map((party) => party.id));
  const counts = isSplitCounts(registeredVoterCounts)
    ? Object.values(registeredVoterCounts.splits)
    : [registeredVoterCounts];
  return counts.every((count) =>
    Object.keys(count.byParty ?? {}).every((partyId) => partyIds.has(partyId))
  );
}

/**
 * Whether a precinct's registered voter counts are a single count for a
 * precinct without splits, or counts for only its own splits.
 */
export function registeredVoterCountsMatchPrecinct(
  precinct: Precinct,
  registeredVoterCounts: PrecinctRegisteredVoterCountByPartyEntry
): boolean {
  if (!hasSplits(precinct)) {
    return isPrecinctCount(registeredVoterCounts);
  }
  const splitIds = new Set(precinct.splits.map((split) => split.id));
  return (
    isSplitCounts(registeredVoterCounts) &&
    Object.keys(registeredVoterCounts.splits).every((splitId) =>
      splitIds.has(splitId)
    )
  );
}
