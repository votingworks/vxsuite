import type {
  PartyId,
  PrecinctId,
  PrecinctSplitId,
  RegisteredVoterCount,
} from '@votingworks/types';

/**
 * A stored party or nonpartisan registered voter count for a precinct or split.
 */
export interface PartyRegisteredVoterCountRow {
  readonly id: PrecinctId | PrecinctSplitId;
  // null is nonpartisan
  readonly partyId: PartyId | null;
  readonly count: number;
}

/**
 * The party and nonpartisan counts of a registered voter count.
 */
export interface PartyBreakdown {
  readonly byParty: Record<PartyId, number>;
  nonpartisan?: number;
}

/**
 * Converts a count's party breakdown into rows to store, with the nonpartisan
 * count as a row with a null party.
 */
export function toPartyRegisteredVoterCountRows(
  id: PrecinctId | PrecinctSplitId,
  count: RegisteredVoterCount
): PartyRegisteredVoterCountRow[] {
  if (count.byParty === undefined) return [];
  const rows: PartyRegisteredVoterCountRow[] = Object.entries(
    count.byParty
  ).map(([partyId, partyCount]) => ({
    id,
    partyId,
    count: partyCount,
  }));
  if (count.nonpartisan !== undefined) {
    rows.push({ id, partyId: null, count: count.nonpartisan });
  }
  return rows;
}

/**
 * Groups stored party rows into a party breakdown per precinct or split ID.
 */
export function groupPartyRegisteredVoterCounts(
  rows: readonly PartyRegisteredVoterCountRow[]
): Map<PrecinctId | PrecinctSplitId, PartyBreakdown> {
  const breakdownsById = new Map<
    PrecinctId | PrecinctSplitId,
    PartyBreakdown
  >();
  for (const { id, partyId, count } of rows) {
    const breakdown = breakdownsById.get(id) ?? { byParty: {} };
    if (partyId === null) {
      breakdown.nonpartisan = count;
    } else {
      breakdown.byParty[partyId] = count;
    }
    breakdownsById.set(id, breakdown);
  }
  return breakdownsById;
}

/**
 * Builds a registered voter count from its stored total, whether it has a party
 * breakdown, and its party rows. A breakdown with no rows is empty, not absent.
 */
export function buildRegisteredVoterCount(
  total: number,
  hasPartyBreakdown: boolean,
  breakdown?: PartyBreakdown
): RegisteredVoterCount {
  if (!hasPartyBreakdown) return { total };
  return { total, ...(breakdown ?? { byParty: {} }) };
}
