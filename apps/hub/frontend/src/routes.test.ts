import { expect, test } from 'vitest';
import { DEFAULT_SYSTEM_SETTINGS } from '@votingworks/types';
import { jurisdiction } from '../test/api_helpers.tsx';
import {
  electionInfoFromElection,
  primaryElectionRecord,
} from '../test/fixtures.ts';
import { electionNavRoutes, routes } from './routes.ts';

const { election } = primaryElectionRecord(jurisdiction.id);
const electionInfo = electionInfoFromElection(election);
const registeredVotersPath = routes.election(election.id).registeredVoters.root
  .path;

function navPaths(stateFeatures: Parameters<typeof electionNavRoutes>[2]) {
  return electionNavRoutes(
    electionInfo,
    DEFAULT_SYSTEM_SETTINGS,
    stateFeatures
  ).map((route) => route.path);
}

test('Registered Voters is in the nav unless counts are disabled', () => {
  expect(navPaths({})).toContain(registeredVotersPath);
  expect(navPaths({ DISABLE_REGISTERED_VOTER_COUNTS: true })).not.toContain(
    registeredVotersPath
  );
});
