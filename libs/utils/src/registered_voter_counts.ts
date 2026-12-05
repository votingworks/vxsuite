import { assert } from '@votingworks/basics';
import {
  type Election,
  type ElectionRegisteredVoterCountsByParty,
  ElectionRegisteredVoterCountsByPartySchema,
  listRegisteredVoterCounts,
} from '@votingworks/types';
import { ballotStyleHasPrecinctOrSplit } from './ballot_styles.ts';

/**
 * Whether each party breakdown includes a count for every party with a ballot
 * style in its precinct or split.
 */
export function hasValidRegisteredVoterCountParties(
  election: Election,
  counts: ElectionRegisteredVoterCountsByParty
): boolean {
  return listRegisteredVoterCounts(election.precincts, counts).every(
    ({ precinctOrSplit, count }) => {
      const byParty = count?.byParty;
      if (byParty === undefined) return true;
      return election.ballotStyles
        .filter((ballotStyle) =>
          ballotStyleHasPrecinctOrSplit(ballotStyle, precinctOrSplit)
        )
        .every(
          ({ partyId }) =>
            partyId === undefined || byParty[partyId] !== undefined
        );
    }
  );
}

/**
 * Asserts that each count's party breakdown sums to its total and includes
 * every party with a ballot style in the precinct or split.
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
    'Registered voter counts by party must include every party with a ballot style in each precinct and split'
  );
}
