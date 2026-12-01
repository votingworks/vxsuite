import * as builders from '../builders.ts';

export const electionJson = builders.election(
  'data/electionCombinedBallotPrimary/election.json'
);
export const { readElection, readElectionDefinition } = electionJson;
