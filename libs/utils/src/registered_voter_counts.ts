import { assert } from '@votingworks/basics';
import {
  type Election,
  type ElectionRegisteredVoterCountsByParty,
  ElectionRegisteredVoterCountsByPartySchema,
  listRegisteredVoterCounts,
  type Party,
} from '@votingworks/types';

/**
 * The parties each registered voter count breakdown must include: every party
 * in a combined ballot primary, otherwise every party with a ballot style in
 * the election.
 */
export function getRegisteredVoterCountParties(
  election: Pick<Election, 'type' | 'primaryType' | 'parties' | 'ballotStyles'>
): Party[] {
  if (election.type === 'primary' && election.primaryType === 'combined') {
    return [...election.parties];
  }
  const ballotStylePartyIds = new Set(
    election.ballotStyles.map(({ partyId }) => partyId)
  );
  return election.parties.filter((party) => ballotStylePartyIds.has(party.id));
}

/**
 * Whether each party breakdown includes a count for every party returned by
 * {@link getRegisteredVoterCountParties}.
 */
export function hasValidRegisteredVoterCountParties(
  election: Pick<
    Election,
    'type' | 'primaryType' | 'parties' | 'ballotStyles' | 'precincts'
  >,
  counts: ElectionRegisteredVoterCountsByParty
): boolean {
  const parties = getRegisteredVoterCountParties(election);
  return listRegisteredVoterCounts(election.precincts, counts).every(
    ({ count }) => {
      const byParty = count?.byParty;
      return (
        byParty === undefined ||
        parties.every((party) => byParty[party.id] !== undefined)
      );
    }
  );
}

/**
 * Asserts that each count's party breakdown sums to its total and includes
 * every party returned by {@link getRegisteredVoterCountParties}.
 */
export function validateRegisteredVoterCountBreakdowns(
  election: Election,
  counts: ElectionRegisteredVoterCountsByParty
): void {
  assert(
    ElectionRegisteredVoterCountsByPartySchema.safeParse(counts).success,
    'Party and nonpartisan registered voter counts must sum to the total'
  );
  assert(
    hasValidRegisteredVoterCountParties(election, counts),
    'Registered voter counts by party must include every party with a ballot style in the election, or every party in a combined ballot primary'
  );
}
