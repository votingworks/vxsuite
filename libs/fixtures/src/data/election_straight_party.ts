import * as builders from '../builders.ts';

const electionJson = builders.election(
  'data/electionStraightParty/election.json'
);
export const { readElection, readElectionDefinition } = electionJson;
