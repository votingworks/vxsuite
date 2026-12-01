import * as builders from '../builders.ts';

export const { readElection, readElectionDefinition } = builders.election(
  'data/electionWithMsEitherNeither/electionWithMsEitherNeither.json'
);
