import {
  type Election,
  type ElectionRegisteredVoterCountsByParty,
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
