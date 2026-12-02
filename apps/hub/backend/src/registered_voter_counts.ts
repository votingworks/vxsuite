import { assert } from '@votingworks/basics';
import {
  type Election,
  type ElectionRegisteredVoterCountsByParty,
  ElectionRegisteredVoterCountsByPartySchema,
} from '@votingworks/types';
import { hasValidRegisteredVoterCountParties } from '@votingworks/utils';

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
