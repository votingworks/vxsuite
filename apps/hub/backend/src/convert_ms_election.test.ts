import { test, expect, vi, beforeAll, afterAll } from 'vitest';
import { mockBaseLogger } from '@votingworks/logging';
import {
  type Election,
  LATEST_SOFTWARE_VERSION,
  safeParseElection,
} from '@votingworks/types';
import {
  addDefaultPollingPlaces,
  getStateFeaturesConfig,
} from '@votingworks/election-definition-backend';
import { convertMsElection } from './convert_ms_election.ts';
import { TestStore } from '../test/test_store.ts';
import type { Jurisdiction } from './types.ts';
import { readFixture } from '../test/helpers.ts';
import { vxOrganization } from '../test/mocks.ts';
import { defaultSystemSettings } from './system_settings.ts';

const logger = mockBaseLogger({ fn: vi.fn });
const testStore = new TestStore(logger);
const store = testStore.getStore();
const jurisdiction: Jurisdiction = {
  id: 'test-jurisdiction-id',
  name: 'Test Jurisdiction',
  stateCode: 'MS',
  softwareVersion: LATEST_SOFTWARE_VERSION,
  organization: vxOrganization,
};

beforeAll(async () => {
  await testStore.init();
  await store.createOrganization(vxOrganization);
  await store.createJurisdiction(jurisdiction);
});

afterAll(async () => {
  await testStore.cleanUp();
});

async function expectValidElection(election: Election) {
  await store.createElection({
    jurisdiction,
    election,
    isMiCombinedBallotPrimary: false,
    ballotTemplateId: 'VxDefaultBallot',
    systemSettings: defaultSystemSettings(jurisdiction),
  });
  // MS is a non-editing state, so the working election is stored without
  // polling places; they are generated at export. Validate the export form.
  const stored = (await store.getElection(election.id)).election;
  expect(
    safeParseElection(
      addDefaultPollingPlaces(
        stored,
        getStateFeaturesConfig(jurisdiction),
        defaultSystemSettings(jurisdiction)
      )
    ).err()
  ).toBeUndefined();
}

test('convert general election', async () => {
  const election = convertMsElection(
    'election-id-1',
    readFixture('ms-sems-election-general-10.csv'),
    readFixture('ms-sems-election-candidates-general-10.csv')
  );
  await expectValidElection(election);
  expect(election).toMatchSnapshot();
});

test('convert primary election', async () => {
  const election = convertMsElection(
    'election-id-2',
    readFixture('ms-sems-election-primary-60.csv'),
    readFixture('ms-sems-election-candidates-primary-60.csv')
  );
  await expectValidElection(election);
  expect(election).toMatchSnapshot();
});

test('convert election with ballot measures', async () => {
  const election = convertMsElection(
    'election-id-3',
    readFixture('ms-sems-election-general-ballot-measures-10.csv'),
    readFixture('ms-sems-election-candidates-general-ballot-measures-10.csv')
  );
  await expectValidElection(election);
  expect(election).toMatchSnapshot();
});

test('convert election with precinct splits', async () => {
  const election = convertMsElection(
    'election-id-4',
    readFixture('ms-sems-election-primary-precinct-splits-75.csv'),
    readFixture('ms-sems-election-candidates-primary-precinct-splits-75.csv')
  );
  await expectValidElection(election);
  expect(election).toMatchSnapshot();
});

test('convert election with districts that share a label', async () => {
  const election = convertMsElection(
    'election-id-5',
    readFixture('ms-sems-election-general-10.csv').replaceAll(
      /Election Commissioner [0-9]+/g,
      'Election Commissioner'
    ),
    readFixture('ms-sems-election-candidates-general-10.csv')
  );
  await expectValidElection(election);

  const districtNames = election.districts.map((district) => district.name);
  expect(districtNames).toEqual([
    'United States',
    'US House Of Representatives',
    'Supreme Court Justice',
    'Election Commissioner (575000501)',
    'Election Commissioner (575000503)',
    'Election Commissioner (575000505)',
    'School Board District 3',
    'School Board District 4',
  ]);
});
