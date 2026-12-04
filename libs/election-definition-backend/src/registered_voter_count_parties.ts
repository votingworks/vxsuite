import {
  isSplitCounts,
  type Party,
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
