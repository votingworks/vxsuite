import * as builders from './builders.ts';

export { asElectionDefinition } from './util.ts';
export * as electionGridLayoutNewHampshireTestBallotFixtures from './data/election_grid_layout_new_hampshire_test_ballot.ts';
export * as electionGridLayoutNewHampshireHudsonFixtures from './data/election_grid_layout_new_hampshire_hudson.ts';
export * as electionFamousNames2021Fixtures from './data/election_famous_names_2021.ts';
export * as electionMultiPartyPrimaryFixtures from './data/election_multi_party_primary.ts';
export * as electionTwoPartyPrimaryFixtures from './data/election_two_party_primary.ts';
export * as electionPrimaryPrecinctSplitsFixtures from './data/election_primary_precinct_splits.ts';
export * as electionWithMsEitherNeitherFixtures from './data/election_with_ms_either_neither.ts';
export * as electionSimpleSinglePrecinctFixtures from './data/election_simple_single_precinct.ts';
export * as electionCombinedBallotPrimaryFixtures from './data/election_combined_ballot_primary.ts';
export * as sampleBallotImages from './data/sample_ballot_images.ts';
export {
  readElectionDefinition as readElectionGeneralDefinition,
  readElection as readElectionGeneral,
} from './data/election_general.ts';
export * as electionGeneralFixtures from './data/election_general.ts';
export {
  readElectionDefinition as readMultiPartyPrimaryElectionDefinition,
  readElection as readMultiPartyPrimaryElection,
} from './data/election_multi_party_primary.ts';
export {
  readElectionDefinition as readElectionTwoPartyPrimaryDefinition,
  readElection as readElectionTwoPartyPrimary,
} from './data/election_two_party_primary.ts';
export {
  readElectionDefinition as readElectionWithMsEitherNeitherDefinition,
  readElection as readElectionWithMsEitherNeither,
} from './data/election_with_ms_either_neither.ts';
export {
  readElectionDefinition as readElectionCombinedBallotPrimaryDefinition,
  readElection as readElectionCombinedBallotPrimary,
} from './data/election_combined_ballot_primary.ts';
export {
  readElectionDefinition as readElectionStraightPartyDefinition,
  readElection as readElectionStraightParty,
} from './data/election_straight_party.ts';
export * as electionStraightPartyFixtures from './data/election_straight_party.ts';
export const systemSettings = builders.file('data/systemSettings.json');
export * from './tmpdir.ts';
