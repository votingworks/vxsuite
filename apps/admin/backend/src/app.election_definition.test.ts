import { Buffer } from 'node:buffer';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { basename, dirname, join } from 'node:path';
import { readElectionPackageFromFile } from '@votingworks/backend';
import { createElectionPackageZipArchive } from '@votingworks/backend/test-utils';
import {
  assert,
  assertDefined,
  DateWithoutTime,
  deferred,
  err,
  find,
  ok,
} from '@votingworks/basics';
import {
  type ElectionInfoUpdate,
  type ElectionPackageAndBallotsOutput,
  getStateFeaturesConfig,
  renderElectionPackageAndBallots,
  stateDefaultSystemSettings,
  stateFeatureConfigs,
} from '@votingworks/election-definition-backend';
import { describeElectionDefinitionMethods } from '@votingworks/election-definition-backend/test-utils';
import {
  asElectionDefinition,
  electionCombinedBallotPrimaryFixtures,
  electionFamousNames2021Fixtures,
  electionStraightPartyFixtures,
  readElectionGeneralDefinition,
} from '@votingworks/fixtures';
import {
  closedPrimaryConfig,
  generateBallotStyles,
  renderBallotPreview,
  type ElectionTypeConfig,
} from '@votingworks/hmpb';
import { HP_4001_PRINTER_CONFIG, PrintSides } from '@votingworks/printing';
import { LogEventId } from '@votingworks/logging';
import {
  type BallotStyle,
  BallotType,
  type CandidateContest,
  type Contest,
  DEFAULT_SYSTEM_SETTINGS,
  type Election,
  ElectionPackageFileName,
  type ElectionType,
  hasSplits,
  HmpbBallotPaperSize,
  LanguageCode,
  type Party,
  type PollingPlace,
  type Precinct,
  type PrimaryElectionType,
  type RegisteredVoterCount,
  type StraightPartyContest,
  type SystemSettings,
  type YesNoContest,
} from '@votingworks/types';
import { suppressingConsoleOutput } from '@votingworks/test-utils';
import {
  BooleanEnvironmentVariableName,
  getEntries,
  getFeatureFlagMock,
  openZip,
  readTextEntry,
} from '@votingworks/utils';
import {
  attachUsbDrive,
  buildTestEnvironment,
  configureMachine,
  mockElectionManagerAuth,
  mockSystemAdministratorAuth,
  saveTmpFile,
} from '../test/app.ts';
import { loadStringsAndAudio } from './election_definition/audio.ts';

const featureFlagMock = getFeatureFlagMock();
vi.mock(import('@votingworks/utils'), async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

vi.mock(
  import('@votingworks/election-definition-backend'),
  async (importActual) => {
    const actual = await importActual();
    return {
      ...actual,
      getStateFeaturesConfig: vi.fn(actual.getStateFeaturesConfig),
      renderElectionPackageAndBallots: vi.fn(
        actual.renderElectionPackageAndBallots
      ),
      stateDefaultSystemSettings: vi.fn(actual.stateDefaultSystemSettings),
    };
  }
);

vi.mock(import('@votingworks/hmpb'), async (importActual) => {
  const actual = await importActual();
  return {
    ...actual,
    generateBallotStyles: vi.fn(actual.generateBallotStyles),
    renderBallotPreview: vi.fn(actual.renderBallotPreview),
  };
});

const electionDefinition = readElectionGeneralDefinition();

beforeEach(() => {
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.ENABLE_ADMIN_ELECTION_DESIGN
  );
  vi.stubEnv('VX_MACHINE_STATE', 'DEMO');
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-05T12:00:00') });
});

afterEach(() => {
  featureFlagMock.resetFeatureFlags();
  vi.mocked(getStateFeaturesConfig).mockReset();
  vi.mocked(renderElectionPackageAndBallots).mockReset();
  vi.mocked(stateDefaultSystemSettings).mockReset();
  vi.mocked(generateBallotStyles).mockReset();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('election definition methods', () => {
  describeElectionDefinitionMethods(() => {
    const { electionDefinitionApiClient, auth } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);
    return {
      methods: electionDefinitionApiClient,
      createElection: () =>
        electionDefinitionApiClient.createInProgressElection(),
      expectedStateFeatures: stateFeatureConfigs.DEMO,
    };
  });
});

test('is disabled when the feature flag is off', async () => {
  featureFlagMock.resetFeatureFlags();
  const { apiClient, electionDefinitionApiClient, auth } =
    buildTestEnvironment();
  mockSystemAdministratorAuth(auth);

  expect(await apiClient.isElectionDefinitionEnabled()).toEqual(false);
  await expect(
    electionDefinitionApiClient.getCurrentInProgressElection()
  ).rejects.toThrow('election-definition:disabled');
});

test('requires a system administrator', async () => {
  const { electionDefinitionApiClient, auth } = buildTestEnvironment();

  await expect(
    electionDefinitionApiClient.getCurrentInProgressElection()
  ).rejects.toThrow('auth:forbidden');

  mockElectionManagerAuth(auth, electionDefinition.election);
  await expect(
    electionDefinitionApiClient.createInProgressElection()
  ).rejects.toThrow('auth:forbidden');
});

test('create, edit and discard an election definition', async () => {
  const { apiClient, electionDefinitionApiClient, auth, logger } =
    buildTestEnvironment();
  mockSystemAdministratorAuth(auth);

  expect(await apiClient.isElectionDefinitionEnabled()).toEqual(true);
  expect(
    await electionDefinitionApiClient.getCurrentInProgressElection()
  ).toEqual(null);

  const electionId =
    await electionDefinitionApiClient.createInProgressElection();
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.ElectionDefinitionCreated,
    {
      message: `Created election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(
    await electionDefinitionApiClient.getCurrentInProgressElection()
  ).toEqual(await electionDefinitionApiClient.getElectionInfo({ electionId }));
  expect(
    await electionDefinitionApiClient.getElectionInfo({ electionId })
  ).toEqual({
    electionId,
    type: 'general',
    primaryType: null,
    date: new DateWithoutTime('2026-11-05'),
    title: '',
    state: 'DEMO',
    jurisdictionName: '',
    seal: '',
    languageCodes: [LanguageCode.ENGLISH],
  });
  expect(
    await electionDefinitionApiClient.getStateFeatures({ electionId })
  ).toEqual(stateFeatureConfigs.DEMO);

  const electionInfoUpdate: ElectionInfoUpdate = {
    electionId,
    type: 'primary',
    primaryType: 'closed',
    date: new DateWithoutTime('2027-03-02'),
    title: ' Primary Election ',
    state: 'Demo State',
    jurisdictionName: 'Demo County',
    seal: '<svg>seal</svg>',
    signatureImage: '<svg>signature</svg>',
    signatureCaption: 'Clerk',
    languageCodes: [LanguageCode.ENGLISH, LanguageCode.SPANISH],
  };
  expect(
    await electionDefinitionApiClient.updateElectionInfo(electionInfoUpdate)
  ).toEqual(ok());
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.ElectionDefinitionInfoUpdated,
    {
      message: `Updated election info for election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(
    await electionDefinitionApiClient.getElectionInfo({ electionId })
  ).toEqual({
    ...electionInfoUpdate,
    title: 'Primary Election',
  });
  expect(
    await electionDefinitionApiClient.getCurrentInProgressElection()
  ).toEqual({
    ...electionInfoUpdate,
    title: 'Primary Election',
  });

  const {
    signatureImage: _signatureImage,
    signatureCaption: _signatureCaption,
    ...withoutSignature
  } = electionInfoUpdate;
  expect(
    await electionDefinitionApiClient.updateElectionInfo(withoutSignature)
  ).toEqual(ok());
  expect(
    await electionDefinitionApiClient.getElectionInfo({ electionId })
  ).toEqual({
    ...withoutSignature,
    title: 'Primary Election',
  });

  await electionDefinitionApiClient.deleteElection({ electionId });
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.ElectionDefinitionDiscarded,
    {
      message: `Discarded election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(
    await electionDefinitionApiClient.getCurrentInProgressElection()
  ).toEqual(null);
});

test('deleting an unknown election definition fails', async () => {
  const { electionDefinitionApiClient, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);

  await suppressingConsoleOutput(() =>
    expect(
      electionDefinitionApiClient.deleteElection({ electionId: 'unknown' })
    ).rejects.toThrow('Election definition not found')
  );
});

test('only one election definition at a time', async () => {
  const { electionDefinitionApiClient, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);

  await electionDefinitionApiClient.createInProgressElection();
  await suppressingConsoleOutput(() =>
    expect(
      electionDefinitionApiClient.createInProgressElection()
    ).rejects.toThrow('An election definition already exists.')
  );
});

test('cannot create an election definition while configured', async () => {
  const { apiClient, electionDefinitionApiClient, auth } =
    buildTestEnvironment();
  await configureMachine(apiClient, auth, electionDefinition);
  mockSystemAdministratorAuth(auth);

  await suppressingConsoleOutput(() =>
    expect(
      electionDefinitionApiClient.createInProgressElection()
    ).rejects.toThrow(
      'Cannot create an election definition while an election is configured.'
    )
  );
});

test('rejects requests for another election', async () => {
  const { electionDefinitionApiClient, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);

  await suppressingConsoleOutput(() =>
    expect(
      electionDefinitionApiClient.getElectionInfo({ electionId: 'missing' })
    ).rejects.toThrow('Election definition not found')
  );

  await electionDefinitionApiClient.createInProgressElection();
  await suppressingConsoleOutput(() =>
    expect(
      electionDefinitionApiClient.getStateFeatures({ electionId: 'missing' })
    ).rejects.toThrow('Election definition not found')
  );
});

test('unconfiguring removes the election definition', async () => {
  const { apiClient, electionDefinitionApiClient, auth } =
    buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  await electionDefinitionApiClient.createInProgressElection();

  await apiClient.unconfigure();
  expect(
    await electionDefinitionApiClient.getCurrentInProgressElection()
  ).toEqual(null);
});

test('unsupported machine state', async () => {
  vi.stubEnv('VX_MACHINE_STATE', 'MI');
  const { apiClient, electionDefinitionApiClient, auth } =
    buildTestEnvironment();
  mockSystemAdministratorAuth(auth);

  expect(await apiClient.isElectionDefinitionEnabled()).toEqual(false);
  await expect(
    electionDefinitionApiClient.createInProgressElection()
  ).rejects.toThrow('election-definition:disabled');
});

test('rejects combined ballot primaries when the state does not support them', async () => {
  const { electionDefinitionApiClient, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId =
    await electionDefinitionApiClient.createInProgressElection();
  const electionInfo = await electionDefinitionApiClient.getElectionInfo({
    electionId,
  });

  await suppressingConsoleOutput(() =>
    expect(
      electionDefinitionApiClient.updateElectionInfo({
        ...electionInfo,
        title: 'Primary Election',
        jurisdictionName: 'Demo County',
        type: 'primary',
        primaryType: 'combined',
      })
    ).rejects.toThrow(
      'Combined ballot primaries are not supported in this state.'
    )
  );
});

test('saves a combined ballot primary when the state supports it', async () => {
  vi.mocked(getStateFeaturesConfig).mockReturnValue({
    COMBINED_BALLOT_PRIMARIES: true,
  });
  const { electionDefinitionApiClient, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId =
    await electionDefinitionApiClient.createInProgressElection();
  const electionInfo = await electionDefinitionApiClient.getElectionInfo({
    electionId,
  });
  expect(electionInfo.primaryType).toBeNull();

  (
    await electionDefinitionApiClient.updateElectionInfo({
      ...electionInfo,
      title: 'Primary Election',
      jurisdictionName: 'Demo County',
      type: 'primary',
      primaryType: 'combined',
    })
  ).unsafeUnwrap();
  expect(
    await electionDefinitionApiClient.getElectionInfo({ electionId })
  ).toMatchObject({ type: 'primary', primaryType: 'combined' });
});

test('edit districts', async () => {
  const { electionDefinitionApiClient, auth, logger } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId =
    await electionDefinitionApiClient.createInProgressElection();
  expect(
    await electionDefinitionApiClient.listDistricts({ electionId })
  ).toEqual([]);

  expect(
    await electionDefinitionApiClient.updateDistricts({
      electionId,
      newDistricts: [
        { id: 'district-1', name: 'District 1' },
        { id: 'district-2', name: 'District 2' },
      ],
    })
  ).toEqual(ok());
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionDistrictsUpdated,
    {
      message: `Updated districts for election definition ${electionId}.`,
      disposition: 'success',
    }
  );

  expect(
    await electionDefinitionApiClient.updateDistricts({
      electionId,
      deletedDistrictIds: ['district-1'],
      updatedDistricts: [{ id: 'district-2', name: 'District 1' }],
    })
  ).toEqual(ok());
  expect(
    await electionDefinitionApiClient.listDistricts({ electionId })
  ).toEqual([{ id: 'district-2', name: 'District 1' }]);
});

test('rejects duplicate district names', async () => {
  const { electionDefinitionApiClient, auth, logger } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId =
    await electionDefinitionApiClient.createInProgressElection();
  (
    await electionDefinitionApiClient.updateDistricts({
      electionId,
      newDistricts: [{ id: 'district-1', name: 'District 1' }],
    })
  ).unsafeUnwrap();

  expect(
    await electionDefinitionApiClient.updateDistricts({
      electionId,
      newDistricts: [{ id: 'district-2', name: 'District 1' }],
    })
  ).toEqual(err({ code: 'duplicate-name', districtId: 'district-2' }));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionDistrictsUpdated,
    {
      message: `Error updating districts for election definition ${electionId}: district district-2 has a duplicate name.`,
      disposition: 'failure',
    }
  );
  expect(
    await electionDefinitionApiClient.listDistricts({ electionId })
  ).toEqual([{ id: 'district-1', name: 'District 1' }]);
});

test('rejects invalid districts', async () => {
  const { electionDefinitionApiClient, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId =
    await electionDefinitionApiClient.createInProgressElection();

  await suppressingConsoleOutput(() =>
    expect(
      electionDefinitionApiClient.updateDistricts({
        electionId,
        newDistricts: [{ id: 'district-1', name: '' }],
      })
    ).rejects.toThrow()
  );

  await suppressingConsoleOutput(() =>
    expect(
      electionDefinitionApiClient.updateDistricts({
        electionId: 'missing',
        newDistricts: [{ id: 'district-1', name: 'District 1' }],
      })
    ).rejects.toThrow('Election definition not found')
  );
  await suppressingConsoleOutput(() =>
    expect(
      electionDefinitionApiClient.listDistricts({ electionId: 'missing' })
    ).rejects.toThrow('Election definition not found')
  );
  expect(
    await electionDefinitionApiClient.listDistricts({ electionId })
  ).toEqual([]);
});

const democrats: Party = {
  id: 'party-1',
  name: 'Democrat',
  fullName: 'Democratic Party',
  abbrev: 'D',
};

test('edit parties', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  expect(await api.listParties({ electionId })).toEqual([]);

  const republicans: Party = {
    id: 'party-2',
    name: 'Republican',
    fullName: 'Republican Party',
    abbrev: 'R',
  };
  expect(
    await api.updateParties({
      electionId,
      newParties: [republicans, democrats],
    })
  ).toEqual(ok());
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPartiesUpdated,
    {
      message: `Updated parties for election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(await api.listParties({ electionId })).toEqual([
    democrats,
    republicans,
  ]);

  const renamedRepublicans: Party = { ...republicans, name: 'Democrat' };
  expect(
    await api.updateParties({
      electionId,
      deletedPartyIds: [democrats.id],
      updatedParties: [renamedRepublicans],
    })
  ).toEqual(ok());
  expect(await api.listParties({ electionId })).toEqual([renamedRepublicans]);
});

test.each([
  {
    conflict: { name: 'Democrat', fullName: 'Democratic Party', abbrev: 'D' },
    code: 'duplicate-name',
    description: 'short name',
  },
  {
    conflict: { name: 'Other', fullName: 'Democratic Party', abbrev: 'D' },
    code: 'duplicate-full-name',
    description: 'full name',
  },
  {
    conflict: { name: 'Other', fullName: 'Other Party', abbrev: 'D' },
    code: 'duplicate-abbrev',
    description: 'abbreviation',
  },
] as const)(
  'rejects a party with a duplicate $description',
  async ({ conflict, code, description }) => {
    const {
      electionDefinitionApiClient: api,
      auth,
      logger,
    } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);
    const electionId = await api.createInProgressElection();
    (
      await api.updateParties({ electionId, newParties: [democrats] })
    ).unsafeUnwrap();

    expect(
      await api.updateParties({
        electionId,
        newParties: [{ id: 'party-2', ...conflict }],
      })
    ).toEqual(err({ code, partyId: 'party-2' }));
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.ElectionDefinitionPartiesUpdated,
      {
        message: `Error updating parties for election definition ${electionId}: party party-2 has a duplicate ${description}.`,
        disposition: 'failure',
      }
    );
    expect(await api.listParties({ electionId })).toEqual([democrats]);
  }
);

test('rejects deleting a party that would make two contests the same', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  (
    await api.updateDistricts({
      electionId,
      newDistricts: [{ id: 'district-1', name: 'District 1' }],
    })
  ).unsafeUnwrap();
  (
    await api.updateParties({ electionId, newParties: [democrats] })
  ).unsafeUnwrap();
  const contest: CandidateContest = {
    id: 'mayor',
    type: 'candidate',
    title: 'Mayor',
    districtId: 'district-1',
    seats: 1,
    allowWriteIns: true,
    candidates: [],
  };
  for (const newContest of [
    { ...contest, partyId: democrats.id },
    { ...contest, id: 'nonpartisan-mayor' },
  ]) {
    (await api.createContest({ electionId, newContest })).unsafeUnwrap();
  }

  expect(
    await api.updateParties({ electionId, deletedPartyIds: [democrats.id] })
  ).toEqual(err({ code: 'duplicate-contest', partyId: democrats.id }));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPartiesUpdated,
    {
      message: `Error updating parties for election definition ${electionId}: deleting party ${democrats.id} would make two contests the same.`,
      disposition: 'failure',
    }
  );
  expect(await api.listParties({ electionId })).toEqual([democrats]);
});

test('rejects invalid parties and unknown elections', async () => {
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();

  await suppressingConsoleOutput(async () => {
    await expect(
      api.updateParties({
        electionId,
        newParties: [{ ...democrats, abbrev: '' }],
      })
    ).rejects.toThrow();
    await expect(
      api.updateParties({ electionId, updatedParties: [democrats] })
    ).rejects.toThrow('Party not found');

    await expect(api.listParties({ electionId: 'missing' })).rejects.toThrow(
      'Election definition not found'
    );
    await expect(
      api.updateParties({ electionId: 'missing', newParties: [democrats] })
    ).rejects.toThrow('Election definition not found');
  });
  expect(await api.listParties({ electionId })).toEqual([]);
});

const mayor: CandidateContest = {
  id: 'mayor',
  type: 'candidate',
  title: 'Mayor',
  districtId: 'district-1',
  seats: 1,
  allowWriteIns: true,
  candidates: [
    {
      id: 'candidate-1',
      firstName: 'Ada',
      lastName: 'Lovelace',
      name: 'Ada Lovelace',
    },
  ],
};

const measure: YesNoContest = {
  id: 'measure',
  type: 'yesno',
  title: 'Measure 1',
  districtId: 'district-1',
  description: '<p>Should we?</p>',
  options: [
    { id: 'measure-yes', label: 'Yes' },
    { id: 'measure-no', label: 'No' },
  ],
};

async function createElectionWithDistrict(
  api: ReturnType<typeof buildTestEnvironment>['electionDefinitionApiClient']
): Promise<string> {
  const electionId = await api.createInProgressElection();
  (
    await api.updateDistricts({
      electionId,
      newDistricts: [{ id: 'district-1', name: 'District 1' }],
    })
  ).unsafeUnwrap();
  return electionId;
}

async function createElectionWithBallotStyle(
  api: ReturnType<typeof buildTestEnvironment>['electionDefinitionApiClient'],
  {
    precinctName = 'Precinct 1',
    contests,
  }: { precinctName?: string; contests: Contest[] }
) {
  const electionId = await createElectionWithDistrict(api);
  (
    await api.createPrecinct({
      electionId,
      newPrecinct: {
        id: 'precinct-1',
        name: precinctName,
        districtIds: ['district-1'],
      },
    })
  ).unsafeUnwrap();
  for (const newContest of contests) {
    (await api.createContest({ electionId, newContest })).unsafeUnwrap();
  }
  return {
    electionId,
    precinctId: 'precinct-1',
    ballotStyleId: '1_en',
    ballotType: BallotType.Precinct,
    ballotMode: 'official',
  } as const;
}

test('edit contests', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createElectionWithDistrict(api);
  expect(await api.listContests({ electionId })).toEqual([]);

  expect(await api.createContest({ electionId, newContest: measure })).toEqual(
    ok()
  );
  expect(await api.createContest({ electionId, newContest: mayor })).toEqual(
    ok()
  );
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionContestCreated,
    {
      message: `Created contest mayor in election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(await api.listContests({ electionId })).toEqual([mayor, measure]);

  const editedMayor: CandidateContest = { ...mayor, title: 'Mayor of Town' };
  expect(
    await api.updateContest({ electionId, updatedContest: editedMayor })
  ).toEqual(ok());
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionContestUpdated,
    {
      message: `Updated contest mayor in election definition ${electionId}.`,
      disposition: 'success',
    }
  );

  await api.reorderContests({
    electionId,
    contestIds: [measure.id, mayor.id],
  });
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionContestsReordered,
    {
      message: `Reordered contests in election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(await api.listContests({ electionId })).toEqual([
    measure,
    editedMayor,
  ]);

  await api.deleteContest({ electionId, contestId: measure.id });
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionContestDeleted,
    {
      message: `Deleted contest measure from election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(await api.listContests({ electionId })).toEqual([editedMayor]);
});

test.each([
  {
    conflict: { ...mayor, candidates: [] },
    error: 'duplicate-contest',
    description:
      'another contest has the same district, title, seats, term and party',
  },
  {
    conflict: { ...measure, description: '<p>Something else?</p>' },
    error: 'duplicate-contest',
    description: 'another contest has the same district and title',
  },
  {
    conflict: {
      ...mayor,
      title: 'Other',
      candidates: [
        { ...mayor.candidates[0]!, id: 'candidate-2' },
        { ...mayor.candidates[0]!, id: 'candidate-3' },
      ],
    },
    error: 'duplicate-candidate',
    description: 'two of its candidates have the same name',
  },
  {
    conflict: {
      ...measure,
      options: [
        { id: 'measure-yes', label: 'Yes' },
        { id: 'measure-no', label: 'Yes' },
      ],
    },
    error: 'duplicate-option',
    description: 'two of its options have the same label',
  },
] as const)('rejects a contest when $description', async (spec) => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createElectionWithDistrict(api);
  const otherMeasure: YesNoContest = {
    ...measure,
    id: 'other-measure',
    title: 'Other Measure',
  };
  for (const contest of [mayor, measure, otherMeasure]) {
    (
      await api.createContest({ electionId, newContest: contest })
    ).unsafeUnwrap();
  }

  const newContest: Contest = { ...spec.conflict, id: 'new-contest' };
  expect(await api.createContest({ electionId, newContest })).toEqual(
    err(spec.error)
  );
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionContestCreated,
    {
      message: `Error creating contest new-contest in election definition ${electionId}: ${spec.description}.`,
      disposition: 'failure',
    }
  );

  const updatedContest: Contest = { ...spec.conflict, id: otherMeasure.id };
  expect(await api.updateContest({ electionId, updatedContest })).toEqual(
    err(spec.error)
  );
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionContestUpdated,
    {
      message: `Error updating contest ${otherMeasure.id} in election definition ${electionId}: ${spec.description}.`,
      disposition: 'failure',
    }
  );
  expect(await api.listContests({ electionId })).toEqual([
    mayor,
    measure,
    otherMeasure,
  ]);
});

test('rejects invalid contests and unknown elections', async () => {
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createElectionWithDistrict(api);

  await suppressingConsoleOutput(async () => {
    await expect(
      api.createContest({ electionId, newContest: { ...mayor, title: '' } })
    ).rejects.toThrow();
    await expect(
      api.updateContest({ electionId, updatedContest: mayor })
    ).rejects.toThrow('Contest not found');
    await expect(
      api.reorderContests({ electionId, contestIds: [mayor.id] })
    ).rejects.toThrow('Contest list is out of date');
    await expect(
      api.deleteContest({ electionId, contestId: mayor.id })
    ).rejects.toThrow('Contest not found');

    const missing = { electionId: 'missing' } as const;
    await expect(api.listContests(missing)).rejects.toThrow(
      'Election definition not found'
    );
    await expect(
      api.createContest({ ...missing, newContest: mayor })
    ).rejects.toThrow('Election definition not found');
    await expect(
      api.updateContest({ ...missing, updatedContest: mayor })
    ).rejects.toThrow('Election definition not found');
    await expect(
      api.reorderContests({ ...missing, contestIds: [] })
    ).rejects.toThrow('Election definition not found');
    await expect(
      api.deleteContest({ ...missing, contestId: mayor.id })
    ).rejects.toThrow('Election definition not found');
  });
  expect(await api.listContests({ electionId })).toEqual([]);
});

test('ballot layout settings and ballot styles', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createElectionWithDistrict(api);
  expect(await api.getBallotLayoutSettings({ electionId })).toEqual({
    paperSize: HmpbBallotPaperSize.Letter,
    compact: false,
  });

  await api.updateBallotLayoutSettings({
    electionId,
    paperSize: HmpbBallotPaperSize.Legal,
    compact: true,
  });
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionBallotLayoutSettingsUpdated,
    {
      message: `Updated ballot layout settings in election definition ${electionId}: paper size legal, compact density.`,
      disposition: 'success',
    }
  );
  expect(await api.getBallotLayoutSettings({ electionId })).toEqual({
    paperSize: HmpbBallotPaperSize.Legal,
    compact: true,
  });

  await api.updateBallotLayoutSettings({
    electionId,
    paperSize: HmpbBallotPaperSize.Letter,
    compact: false,
  });
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionBallotLayoutSettingsUpdated,
    {
      message: `Updated ballot layout settings in election definition ${electionId}: paper size letter, default density.`,
      disposition: 'success',
    }
  );

  expect(await api.listBallotStyles({ electionId })).toEqual([]);
  (
    await api.createPrecinct({
      electionId,
      newPrecinct: {
        id: 'precinct-1',
        name: 'Precinct 1',
        districtIds: ['district-1'],
      },
    })
  ).unsafeUnwrap();
  (await api.createContest({ electionId, newContest: measure })).unsafeUnwrap();
  expect(await api.listBallotStyles({ electionId })).toEqual([
    {
      id: '1_en',
      groupId: '1',
      precincts: ['precinct-1'],
      districts: ['district-1'],
      languages: [LanguageCode.ENGLISH],
    },
  ]);
});

describe('NON_PARTISAN_PRIMARY_BALLOTS state feature', () => {
  const mockBallotStyles: BallotStyle[] = [
    { districts: [], groupId: '1', id: '1_m', languages: [], precincts: [] },
  ];

  async function setUp() {
    const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);

    const electionId = await api.createInProgressElection();

    const infoRes = await api.updateElectionInfo({
      electionId,
      type: 'primary',
      primaryType: 'closed',
      date: new DateWithoutTime('2027-03-02'),
      title: 'Primary Election',
      state: 'Demo State',
      jurisdictionName: 'Demo County',
      seal: 'seal',
      languageCodes: [LanguageCode.ENGLISH],
    });
    infoRes.unsafeUnwrap();

    const precinctRes = await api.createPrecinct({
      electionId,
      newPrecinct: { id: 'precinct-1', name: 'Precinct 1', districtIds: [] },
    });
    precinctRes.unsafeUnwrap();

    return { api, electionId };
  }

  test('enabled - listBallotStyles generates nonpartisan primary ballots', async () => {
    vi.mocked(getStateFeaturesConfig).mockReturnValue({
      NON_PARTISAN_PRIMARY_BALLOTS: true,
    });

    vi.mocked(generateBallotStyles).mockImplementation((params) => {
      expect(params.election).toEqual<ElectionTypeConfig>(
        closedPrimaryConfig({ withNonPartisanBallots: true })
      );

      return { ballotStyles: mockBallotStyles, candidateOrderings: new Map() };
    });

    const { api, electionId } = await setUp();
    const res = await api.listBallotStyles({ electionId });
    expect(res).toEqual(mockBallotStyles);
  });

  test('disabled - listBallotStyles generates only partisan primary ballot', async () => {
    vi.mocked(getStateFeaturesConfig).mockReturnValue({
      NON_PARTISAN_PRIMARY_BALLOTS: false,
    });

    vi.mocked(generateBallotStyles).mockImplementation((params) => {
      expect(params.election).toEqual<ElectionTypeConfig>(
        closedPrimaryConfig({ withNonPartisanBallots: false })
      );

      return { ballotStyles: mockBallotStyles, candidateOrderings: new Map() };
    });

    const { api, electionId } = await setUp();
    const res = await api.listBallotStyles({ electionId });
    expect(res).toEqual(mockBallotStyles);
  });
});

test('rejects invalid ballot layout settings and unknown elections', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createElectionWithDistrict(api);

  await suppressingConsoleOutput(async () => {
    await expect(
      api.updateBallotLayoutSettings({
        electionId,
        paperSize: 'tabloid' as HmpbBallotPaperSize,
        compact: false,
      })
    ).rejects.toThrow();
    await expect(
      api.updateBallotLayoutSettings({
        electionId,
        paperSize: HmpbBallotPaperSize.Legal,
        compact: 'false' as unknown as boolean,
      })
    ).rejects.toThrow();

    const missing = { electionId: 'missing' } as const;
    await expect(api.listBallotStyles(missing)).rejects.toThrow(
      'Election definition not found'
    );
    await expect(api.getBallotLayoutSettings(missing)).rejects.toThrow(
      'Election definition not found'
    );
    await expect(
      api.updateBallotLayoutSettings({
        ...missing,
        paperSize: HmpbBallotPaperSize.Legal,
        compact: true,
      })
    ).rejects.toThrow('Election definition not found');
  });
  expect(logger.logAsCurrentRole).not.toHaveBeenCalledWith(
    LogEventId.ElectionDefinitionBallotLayoutSettingsUpdated,
    expect.anything()
  );
  expect(await api.getBallotLayoutSettings({ electionId })).toEqual({
    paperSize: HmpbBallotPaperSize.Letter,
    compact: false,
  });
});

test('getBallotPreviewPdf renders a ballot proof and logs it', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const spec = await createElectionWithBallotStyle(api, {
    contests: [mayor, measure],
  });
  const { electionId } = spec;

  const { pdfData, fileName } = (
    await api.getBallotPreviewPdf(spec)
  ).unsafeUnwrap();
  expect(fileName).toEqual(
    'PROOF-official-precinct-ballot-Precinct_1-1_en.pdf'
  );
  expect(new TextDecoder().decode(pdfData.slice(0, 5))).toEqual('%PDF-');
  expect(vi.mocked(renderBallotPreview)).toHaveBeenLastCalledWith(
    expect.objectContaining({
      ballotTemplateId: 'VxDefaultBallot',
      compact: false,
    })
  );
  const { getCandidateOrderings } =
    vi.mocked(renderBallotPreview).mock.lastCall![0];
  expect(
    getCandidateOrderings({
      id: '1_en',
      groupId: '1',
      precincts: ['precinct-1'],
      districts: ['district-1'],
      languages: [LanguageCode.ENGLISH],
    })
  ).toEqual({ mayor: [{ id: 'candidate-1' }] });
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionBallotProofViewed,
    {
      message: `Viewed official precinct ballot proof for ballot style 1_en and precinct precinct-1 in election definition ${electionId}.`,
      disposition: 'success',
    }
  );

  vi.mocked(renderBallotPreview).mockResolvedValueOnce(
    err({ error: 'contestTooLong', contest: measure })
  );
  expect(
    await api.getBallotPreviewPdf({ ...spec, ballotMode: 'test' })
  ).toEqual(err({ error: 'contestTooLong', contest: measure }));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionBallotProofViewed,
    {
      message: `Error rendering test precinct ballot proof for ballot style 1_en and precinct precinct-1 in election definition ${electionId}: contestTooLong`,
      disposition: 'failure',
    }
  );

  await suppressingConsoleOutput(async () => {
    await expect(
      api.getBallotPreviewPdf({ ...spec, electionId: 'missing' })
    ).rejects.toThrow('Election definition not found');
  });

  const electionInfo = await api.getElectionInfo({ electionId });
  (
    await api.updateElectionInfo({
      ...electionInfo,
      title: 'General Election',
      jurisdictionName: 'Demo County',
      languageCodes: [LanguageCode.ENGLISH, LanguageCode.SPANISH],
    })
  ).unsafeUnwrap();
  expect(
    await api.getBallotPreviewPdf({ ...spec, ballotStyleId: '1_es-US' })
  ).toEqual(
    err({ error: 'missingTranslation', languageCode: LanguageCode.SPANISH })
  );
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionBallotProofViewed,
    {
      message: `Error rendering official precinct ballot proof for ballot style 1_es-US and precinct precinct-1 in election definition ${electionId}: missingTranslation`,
      disposition: 'failure',
    }
  );
  expect((await api.getBallotPreviewPdf(spec)).unsafeUnwrap().fileName).toEqual(
    'PROOF-official-precinct-ballot-Precinct_1-1_en.pdf'
  );

  workspace.store.electionDefinition.updateTranslations(
    electionId,
    LanguageCode.SPANISH,
    (
      await api.getTranslations({
        electionId,
        languageCode: LanguageCode.SPANISH,
      })
    ).map((string) => ({
      ...string,
      translatedText: `es: ${string.englishText}`,
    }))
  );
  expect(
    (
      await api.getBallotPreviewPdf({ ...spec, ballotStyleId: '1_es-US' })
    ).unsafeUnwrap().fileName
  ).toEqual('PROOF-official-precinct-ballot-Precinct_1-1_es-US.pdf');
  expect(
    vi.mocked(renderBallotPreview).mock.lastCall![0].ballotStrings[
      LanguageCode.SPANISH
    ]
  ).toMatchObject({
    contestTitle: { mayor: 'es: Mayor' },
    precinctName: { 'precinct-1': 'es: Precinct 1' },
    hmpbOfficialBallot: 'es: Official Ballot',
  });
}, 60_000);

test('printBallotPreviewPdf and saveBallotPreviewPdf print and save a ballot proof', async () => {
  const {
    apiClient,
    electionDefinitionApiClient: api,
    auth,
    logger,
    mockPrinterHandler,
    usbPlatform,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const spec = await createElectionWithBallotStyle(api, {
    contests: [measure],
  });
  const { electionId } = spec;
  await api.updateBallotLayoutSettings({
    electionId,
    paperSize: HmpbBallotPaperSize.Legal,
    compact: false,
  });
  const description = `official precinct ballot proof for ballot style 1_en and precinct precinct-1 in election definition ${electionId}`;

  await api.printBallotPreviewPdf(spec);
  expect(mockPrinterHandler.getPrintJobHistory()).toEqual([]);
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionBallotProofPrinted,
    {
      message: `Error printing ${description}: cannot print without printer connected`,
      disposition: 'failure',
    }
  );

  mockPrinterHandler.connectPrinter(HP_4001_PRINTER_CONFIG);
  await api.printBallotPreviewPdf(spec);
  const [printJob] = mockPrinterHandler.getPrintJobHistory();
  expect(printJob!.options).toEqual({
    size: HmpbBallotPaperSize.Legal,
    sides: PrintSides.TwoSidedLongEdge,
  });
  expect(readFileSync(printJob!.filename).subarray(0, 5).toString()).toEqual(
    '%PDF-'
  );
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionBallotProofPrinted,
    { message: `Printed ${description}.`, disposition: 'success' }
  );

  vi.mocked(renderBallotPreview).mockResolvedValueOnce(
    err({ error: 'contestTooLong', contest: measure })
  );
  await api.printBallotPreviewPdf(spec);
  expect(mockPrinterHandler.getPrintJobHistory()).toHaveLength(1);
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionBallotProofPrinted,
    {
      message: `Error printing ${description}: Ballot proof could not be rendered`,
      disposition: 'failure',
    }
  );

  const filename = 'PROOF-official-precinct-ballot-Precinct_1-1_en.pdf';
  expect(await api.saveBallotPreviewPdf({ ...spec, filename })).toEqual(
    err({ type: 'missing-usb-drive', message: 'No USB drive found' })
  );
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.FileSaved,
    {
      message: `Failed to save ${description} to ${filename} on the USB drive.`,
      disposition: 'failure',
      path: filename,
    }
  );

  await attachUsbDrive(apiClient, usbPlatform);
  const [savedPath] = (
    await api.saveBallotPreviewPdf({ ...spec, filename })
  ).unsafeUnwrap();
  expect(savedPath).toMatch(new RegExp(`/${filename}$`));
  expect(readFileSync(savedPath!).subarray(0, 5).toString()).toEqual('%PDF-');
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.FileSaved,
    {
      message: `Saved ${description} to ${filename} on the USB drive.`,
      disposition: 'success',
      path: filename,
    }
  );
}, 60_000);

test('ballot proof file names are safe to save to a USB drive', async () => {
  const {
    apiClient,
    electionDefinitionApiClient: api,
    auth,
    logger,
    usbPlatform,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const spec = await createElectionWithBallotStyle(api, {
    contests: [measure],
    precinctName: 'North/South: Ward 1?',
  });
  const sanitizedFilename =
    'PROOF-official-precinct-ballot-North_South__Ward_1_-1_en.pdf';

  const { fileName } = (await api.getBallotPreviewPdf(spec)).unsafeUnwrap();
  expect(fileName).toEqual(sanitizedFilename);

  await attachUsbDrive(apiClient, usbPlatform);
  const [savedPath] = (
    await api.saveBallotPreviewPdf({
      ...spec,
      filename: 'PROOF-official-precinct-ballot-North/South:_Ward_1?-1_en.pdf',
    })
  ).unsafeUnwrap();
  expect(savedPath).toMatch(new RegExp(`/${sanitizedFilename}$`));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.FileSaved,
    expect.objectContaining({ path: sanitizedFilename })
  );
}, 60_000);

test('edit precincts', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  (
    await api.updateDistricts({
      electionId,
      newDistricts: [{ id: 'district-1', name: 'District 1' }],
    })
  ).unsafeUnwrap();
  expect(await api.listPrecincts({ electionId })).toEqual([]);
  expect(await api.getRegisteredVoterCounts({ electionId })).toEqual({});

  const precinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    districtIds: ['district-1'],
  };
  expect(
    await api.createPrecinct({
      electionId,
      newPrecinct: precinct,
    })
  ).toEqual(ok());
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPrecinctCreated,
    {
      message: `Created precinct precinct-1 in election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(await api.listPrecincts({ electionId })).toEqual([precinct]);

  const updatedPrecinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    splits: [
      { id: 'split-1', name: 'Split 1', districtIds: ['district-1'] },
      { id: 'split-2', name: 'Split 2', districtIds: [] },
    ],
  };
  expect(
    await api.updatePrecinct({
      electionId,
      updatedPrecinct,
    })
  ).toEqual(ok());
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPrecinctUpdated,
    {
      message: `Updated precinct precinct-1 in election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(await api.listPrecincts({ electionId })).toEqual([updatedPrecinct]);

  await api.deletePrecinct({ electionId, precinctId: 'precinct-1' });
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPrecinctDeleted,
    {
      message: `Deleted precinct precinct-1 from election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(await api.listPrecincts({ electionId })).toEqual([]);
  expect(await api.getRegisteredVoterCounts({ electionId })).toEqual({});
});

test('edit registered voter counts by party', async () => {
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  (
    await api.updateParties({ electionId, newParties: [democrats] })
  ).unsafeUnwrap();

  const precinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    districtIds: [],
  };
  const precinctCount: RegisteredVoterCount = {
    total: 100,
    byParty: { [democrats.id]: 60 },
    nonpartisan: 40,
  };
  (
    await api.createPrecinct({ electionId, newPrecinct: precinct })
  ).unsafeUnwrap();
  (
    await api.updateRegisteredVoterCounts({
      electionId,
      precincts: [
        { precinctId: precinct.id, registeredVoterCounts: precinctCount },
      ],
    })
  ).unsafeUnwrap();
  expect(await api.getRegisteredVoterCounts({ electionId })).toEqual({
    'precinct-1': precinctCount,
  });

  const splitPrecinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    splits: [{ id: 'split-1', name: 'Split 1', districtIds: [] }],
  };
  const splitCount: RegisteredVoterCount = {
    total: 50,
    byParty: { [democrats.id]: 50 },
  };
  (
    await api.updatePrecinct({ electionId, updatedPrecinct: splitPrecinct })
  ).unsafeUnwrap();
  (
    await api.updateRegisteredVoterCounts({
      electionId,
      precincts: [
        {
          precinctId: splitPrecinct.id,
          registeredVoterCounts: { splits: { 'split-1': splitCount } },
        },
      ],
    })
  ).unsafeUnwrap();
  expect(await api.getRegisteredVoterCounts({ electionId })).toEqual({
    'precinct-1': { splits: { 'split-1': splitCount } },
  });

  expect(
    await api.updateRegisteredVoterCounts({
      electionId,
      precincts: [
        {
          precinctId: splitPrecinct.id,
          registeredVoterCounts: {
            splits: {
              'split-1': { total: 10, byParty: { 'unknown-party': 10 } },
            },
          },
        },
      ],
    })
  ).toEqual(err('invalid-registered-voter-count-party'));
  expect(await api.getRegisteredVoterCounts({ electionId })).toEqual({
    'precinct-1': { splits: { 'split-1': splitCount } },
  });
});

test('update registered voter counts for several precincts at once', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  (
    await api.updateParties({ electionId, newParties: [democrats] })
  ).unsafeUnwrap();
  for (const id of ['precinct-1', 'precinct-2']) {
    (
      await api.createPrecinct({
        electionId,
        newPrecinct: { id, name: id, districtIds: [] },
      })
    ).unsafeUnwrap();
  }

  const count: RegisteredVoterCount = {
    total: 100,
    byParty: { [democrats.id]: 60 },
    nonpartisan: 40,
  };
  expect(
    await api.updateRegisteredVoterCounts({
      electionId,
      precincts: [
        { precinctId: 'precinct-1', registeredVoterCounts: count },
        { precinctId: 'precinct-2', registeredVoterCounts: count },
      ],
    })
  ).toEqual(ok());
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPrecinctUpdated,
    {
      message: `Updated registered voter counts for precincts precinct-1, precinct-2 in election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(await api.getRegisteredVoterCounts({ electionId })).toEqual({
    'precinct-1': count,
    'precinct-2': count,
  });

  expect(
    await api.updateRegisteredVoterCounts({
      electionId,
      precincts: [
        {
          precinctId: 'precinct-1',
          registeredVoterCounts: {
            total: 10,
            byParty: { 'unknown-party': 10 },
          },
        },
      ],
    })
  ).toEqual(err('invalid-registered-voter-count-party'));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPrecinctUpdated,
    {
      message: `Error updating registered voter counts for precincts precinct-1 in election definition ${electionId}: registered voter counts include a party that is not in the election.`,
      disposition: 'failure',
    }
  );
  expect(await api.getRegisteredVoterCounts({ electionId })).toEqual({
    'precinct-1': count,
    'precinct-2': count,
  });
});

test('rejects duplicate precinct names and split districts', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  (
    await api.updateDistricts({
      electionId,
      newDistricts: [{ id: 'district-1', name: 'District 1' }],
    })
  ).unsafeUnwrap();
  const precinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    districtIds: [],
  };
  (
    await api.createPrecinct({ electionId, newPrecinct: precinct })
  ).unsafeUnwrap();

  expect(
    await api.createPrecinct({
      electionId,
      newPrecinct: { id: 'precinct-2', name: 'Precinct 1', districtIds: [] },
    })
  ).toEqual(err('duplicate-precinct-name'));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPrecinctCreated,
    {
      message: `Error creating precinct precinct-2 in election definition ${electionId}: another precinct has the same name.`,
      disposition: 'failure',
    }
  );

  expect(
    await api.updatePrecinct({
      electionId,
      updatedPrecinct: {
        id: 'precinct-1',
        name: 'Precinct 1',
        splits: [
          { id: 'split-1', name: 'Split', districtIds: [] },
          { id: 'split-2', name: 'Split', districtIds: ['district-1'] },
        ],
      },
    })
  ).toEqual(err('duplicate-split-name'));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPrecinctUpdated,
    {
      message: `Error updating precinct precinct-1 in election definition ${electionId}: two of its splits have the same name.`,
      disposition: 'failure',
    }
  );

  expect(
    await api.updatePrecinct({
      electionId,
      updatedPrecinct: {
        id: 'precinct-1',
        name: 'Precinct 1',
        splits: [
          { id: 'split-1', name: 'Split 1', districtIds: [] },
          { id: 'split-2', name: 'Split 2', districtIds: [] },
        ],
      },
    })
  ).toEqual(err('duplicate-split-districts'));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPrecinctUpdated,
    {
      message: `Error updating precinct precinct-1 in election definition ${electionId}: two of its splits have the same districts.`,
      disposition: 'failure',
    }
  );
  expect(await api.listPrecincts({ electionId })).toEqual([precinct]);
});

test('rejects invalid precincts and unknown elections', async () => {
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  const precinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    districtIds: [],
  };

  await suppressingConsoleOutput(async () => {
    await expect(
      api.createPrecinct({
        electionId,
        newPrecinct: { ...precinct, name: '' },
      })
    ).rejects.toThrow();
    await expect(
      api.updatePrecinct({ electionId, updatedPrecinct: precinct })
    ).rejects.toThrow('Precinct not found');
    await expect(
      api.deletePrecinct({ electionId, precinctId: 'precinct-1' })
    ).rejects.toThrow('Precinct not found');

    await expect(api.listPrecincts({ electionId: 'missing' })).rejects.toThrow(
      'Election definition not found'
    );
    await expect(
      api.createPrecinct({ electionId: 'missing', newPrecinct: precinct })
    ).rejects.toThrow('Election definition not found');
    await expect(
      api.updatePrecinct({ electionId: 'missing', updatedPrecinct: precinct })
    ).rejects.toThrow('Election definition not found');
    await expect(
      api.deletePrecinct({ electionId: 'missing', precinctId: 'precinct-1' })
    ).rejects.toThrow('Election definition not found');
    await expect(
      api.getRegisteredVoterCounts({ electionId: 'missing' })
    ).rejects.toThrow('Election definition not found');
  });
  expect(await api.listPrecincts({ electionId })).toEqual([]);
});

test('edit polling places', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  (
    await api.createPrecinct({
      electionId,
      newPrecinct: { id: 'precinct-1', name: 'Precinct 1', districtIds: [] },
    })
  ).unsafeUnwrap();
  const generatedPlaces = await api.listPollingPlaces({ electionId });

  const place: PollingPlace = {
    id: 'place-1',
    name: 'Town Hall',
    precincts: { 'precinct-1': { type: 'whole' } },
    type: 'early_voting',
  };
  expect(await api.setPollingPlace({ electionId, place })).toEqual(ok());
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPollingPlaceSaved,
    {
      message: `Saved polling place place-1 in election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(await api.listPollingPlaces({ electionId })).toEqual([
    place,
    ...generatedPlaces,
  ]);

  const updatedPlace: PollingPlace = {
    ...place,
    name: 'Library',
    precincts: {},
    type: 'absentee',
  };
  expect(
    await api.setPollingPlace({ electionId, place: updatedPlace })
  ).toEqual(ok());
  expect(await api.listPollingPlaces({ electionId })).toEqual([
    updatedPlace,
    ...generatedPlaces,
  ]);

  await api.deletePollingPlace({ electionId, id: 'place-1' });
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPollingPlaceDeleted,
    {
      message: `Deleted polling place place-1 from election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(await api.listPollingPlaces({ electionId })).toEqual(generatedPlaces);
});

test('rejects duplicate polling place names and unknown precincts', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  const place: PollingPlace = {
    id: 'place-1',
    name: 'Town Hall',
    precincts: {},
    type: 'election_day',
  };
  (await api.setPollingPlace({ electionId, place })).unsafeUnwrap();

  expect(
    await api.setPollingPlace({
      electionId,
      place: { ...place, id: 'place-2' },
    })
  ).toEqual(err('duplicate-name'));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPollingPlaceSaved,
    {
      message: `Error saving polling place place-2 in election definition ${electionId}: another polling place of the same type has the same name.`,
      disposition: 'failure',
    }
  );

  expect(
    await api.setPollingPlace({
      electionId,
      place: { ...place, precincts: { missing: { type: 'whole' } } },
    })
  ).toEqual(err('invalid-precinct'));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.ElectionDefinitionPollingPlaceSaved,
    {
      message: `Error saving polling place place-1 in election definition ${electionId}: one of its precincts is not in the election.`,
      disposition: 'failure',
    }
  );
  expect(await api.listPollingPlaces({ electionId })).toEqual([place]);
});

test('rejects invalid polling places and unknown elections', async () => {
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  const place: PollingPlace = {
    id: 'place-1',
    name: 'Town Hall',
    precincts: {},
    type: 'election_day',
  };

  await suppressingConsoleOutput(async () => {
    await expect(
      api.setPollingPlace({
        electionId,
        place: { ...place, type: 'mail' as PollingPlace['type'] },
      })
    ).rejects.toThrow();
    await expect(
      api.deletePollingPlace({ electionId, id: 'place-1' })
    ).rejects.toThrow('Polling place not found');

    await expect(
      api.listPollingPlaces({ electionId: 'missing' })
    ).rejects.toThrow('Election definition not found');
    await expect(
      api.setPollingPlace({ electionId: 'missing', place })
    ).rejects.toThrow('Election definition not found');
    await expect(
      api.deletePollingPlace({ electionId: 'missing', id: 'place-1' })
    ).rejects.toThrow('Election definition not found');
  });
  expect(await api.listPollingPlaces({ electionId })).toEqual([]);
});

test('creating a precinct creates an election day polling place for it', async () => {
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  (
    await api.createPrecinct({
      electionId,
      newPrecinct: { id: 'precinct-1', name: 'Precinct 1', districtIds: [] },
    })
  ).unsafeUnwrap();
  (
    await api.updatePrecinct({
      electionId,
      updatedPrecinct: {
        id: 'precinct-1',
        name: 'Precinct A',
        districtIds: [],
      },
    })
  ).unsafeUnwrap();

  expect(await api.listPollingPlaces({ electionId })).toEqual([
    {
      id: expect.any(String),
      name: 'Precinct 1',
      precincts: { 'precinct-1': { type: 'whole' } },
      type: 'election_day',
    },
  ]);
});

test('creating a precinct creates no polling place without EDIT_POLLING_PLACES', async () => {
  vi.mocked(getStateFeaturesConfig).mockReturnValue({
    ...stateFeatureConfigs.DEMO,
    EDIT_POLLING_PLACES: false,
  });
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  (
    await api.createPrecinct({
      electionId,
      newPrecinct: { id: 'precinct-1', name: 'Precinct 1', districtIds: [] },
    })
  ).unsafeUnwrap();

  expect(await api.listPollingPlaces({ electionId })).toEqual([]);
});

test('createInProgressElection seeds system settings from the state profile', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  expect(
    workspace.store.electionDefinition.getSystemSettings(electionId)
  ).toEqual(stateDefaultSystemSettings('DEMO'));
});

test('createInProgressElection seeds test lab system settings on SLI machines', async () => {
  vi.stubEnv('VX_MACHINE_STATE', 'SLI');
  const {
    electionDefinitionApiClient: api,
    auth,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await api.createInProgressElection();
  expect(
    workspace.store.electionDefinition.getSystemSettings(electionId)
  ).toEqual(stateDefaultSystemSettings('SLI'));
  expect(
    workspace.store.electionDefinition.getBallotTemplateId(electionId)
  ).toEqual('VxDefaultBallot');
  expect(await api.getElectionInfo({ electionId })).toMatchObject({
    state: 'SLI',
  });
});

async function createFinalizableElection(
  api: ReturnType<typeof buildTestEnvironment>['electionDefinitionApiClient'],
  { withAbsenteePollingPlace = true } = {}
) {
  const spec = await createElectionWithBallotStyle(api, {
    contests: [mayor, measure],
  });
  (
    await api.updateElectionInfo({
      ...(await api.getElectionInfo({ electionId: spec.electionId })),
      title: 'General Election',
      jurisdictionName: 'Demo County',
    })
  ).unsafeUnwrap();
  if (!withAbsenteePollingPlace) {
    return spec.electionId;
  }
  (
    await api.setPollingPlace({
      electionId: spec.electionId,
      place: {
        id: 'absentee-place',
        name: 'Town Hall',
        type: 'absentee',
        precincts: { 'precinct-1': { type: 'whole' } },
      },
    })
  ).unsafeUnwrap();
  return spec.electionId;
}

function saveAudioClipsForAllStrings(
  workspace: ReturnType<typeof buildTestEnvironment>['workspace'],
  electionId: string
): void {
  const store = workspace.store.electionDefinition;
  const { election } = assertDefined(store.getElection(electionId));
  const { languageCodes } = assertDefined(store.getElectionInfo());
  for (const languageCode of languageCodes) {
    store.updateAudioClips(
      electionId,
      languageCode,
      loadStringsAndAudio(store, election, languageCode).map(
        ({ key, text }) => ({
          key,
          text: assertDefined(text),
          audioData: Buffer.from('ID3 clip'),
        })
      )
    );
  }
}

async function waitForElectionPackage(
  api: ReturnType<typeof buildTestEnvironment>['electionDefinitionApiClient'],
  electionId: string
) {
  return await vi.waitFor(
    async () => {
      const electionPackage = await api.getElectionPackageRenderingStatus({
        electionId,
      });
      if (electionPackage?.status === 'building') {
        throw new Error('Election package is still being built');
      }
      return electionPackage;
    },
    { timeout: 60_000, interval: 100 }
  );
}

test('system limit violations block finalizing when system limit checks are on', async () => {
  vi.stubEnv('VX_MACHINE_STATE', 'SLI');
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  expect(await api.getFinalizeBlocker({ electionId })).toEqual(null);

  const longTitle = 'A'.repeat(101);
  (
    await api.updateElectionInfo({
      ...(await api.getElectionInfo({ electionId })),
      title: longTitle,
    })
  ).unsafeUnwrap();
  expect(await api.getFinalizeBlocker({ electionId })).toEqual({
    title: 'Election Exceeds System Limits',
    message: `Number of characters in text field ${'A'.repeat(49)}… (101) exceeds system limit of 100. Edit the election to stay within system limits before finalizing.`,
    severity: 'warning',
  });
  await expect(api.finalizeElection({ electionId })).rejects.toThrow(
    'Election definition exceeds system limits'
  );
});

test('system limit violations are ignored when system limit checks are disabled', async () => {
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  (
    await api.updateElectionInfo({
      ...(await api.getElectionInfo({ electionId })),
      title: 'A'.repeat(101),
    })
  ).unsafeUnwrap();
  expect(await api.getFinalizeBlocker({ electionId })).toEqual(null);
});

test('finalize locks the election definition, builds its election package and configures VxAdmin with it until unconfigure', async () => {
  const {
    apiClient,
    electionDefinitionApiClient: api,
    auth,
    logger,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  (
    await api.updateParties({ electionId, newParties: [democrats] })
  ).unsafeUnwrap();
  const registeredVoterCount: RegisteredVoterCount = {
    total: 100,
    byParty: { [democrats.id]: 60 },
    nonpartisan: 40,
  };
  (
    await api.updateRegisteredVoterCounts({
      electionId,
      precincts: [
        {
          precinctId: 'precinct-1',
          registeredVoterCounts: registeredVoterCount,
        },
      ],
    })
  ).unsafeUnwrap();
  expect(await api.getElectionPackageRenderingStatus({ electionId })).toEqual(
    null
  );

  saveAudioClipsForAllStrings(workspace, electionId);
  await api.finalizeElection({ electionId });
  expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
    LogEventId.ElectionDefinitionFinalized,
    {
      message: `Finalized election definition ${electionId}; rendering its ballots, building its election package and configuring VxAdmin with it.`,
      disposition: 'success',
    }
  );
  await expect(
    api.updateBallotLayoutSettings({
      electionId,
      paperSize: HmpbBallotPaperSize.Legal,
      compact: false,
    })
  ).rejects.toThrow('Election definition is finalized');
  await expect(api.finalizeElection({ electionId })).rejects.toThrow(
    'Election definition is finalized'
  );

  const electionPackage = await waitForElectionPackage(api, electionId);
  assert(electionPackage?.status === 'succeeded');
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ElectionDefinitionElectionPackageBuilt,
    'system',
    {
      message: `Built the election package for election definition ${electionId}.`,
      disposition: 'success',
    }
  );
  expect(vi.mocked(renderElectionPackageAndBallots)).toHaveBeenLastCalledWith(
    expect.objectContaining({
      outputDirectory: electionId,
      scratchDir: {
        path: expect.stringContaining(
          join(workspace.store.getElectionDefinitionScratchPath(), 'build-')
        ),
      },
    }),
    expect.objectContaining({
      ballotTemplateId: 'VxDefaultBallot',
      shouldExportSampleBallots: false,
      shouldExportTestBallots: true,
    })
  );
  expect(electionPackage.sampleBallotsPath).toBeUndefined();
  expect(
    readdirSync(workspace.store.getElectionDefinitionScratchPath())
  ).toEqual([]);

  const filesPath = workspace.store.getElectionDefinitionFilesPath();
  expect(readdirSync(join(filesPath, electionId)).sort()).toEqual(
    [
      electionPackage.officialBallotsPath,
      assertDefined(electionPackage.testBallotsPath),
    ]
      .map((ballotsPath) => basename(ballotsPath))
      .sort()
  );
  const configuredPackagePath = assertDefined(
    workspace.store.getElectionPackageFilePath(
      assertDefined(workspace.store.getCurrentElectionId())
    )
  );
  const { electionPackage: parsedPackage } = (
    await readElectionPackageFromFile(configuredPackagePath)
  ).unsafeUnwrap();
  expect(parsedPackage.electionDefinition.ballotHash).toEqual(
    electionPackage.ballotHash
  );
  expect(parsedPackage.electionDefinition.election.contests).toHaveLength(2);
  expect(parsedPackage.systemSettings).toEqual(
    stateDefaultSystemSettings('DEMO')
  );
  expect(parsedPackage.registeredVoterCounts).toEqual({ 'precinct-1': 100 });
  expect(parsedPackage.registeredVoterCountsByParty).toEqual({
    'precinct-1': registeredVoterCount,
  });
  expect(
    existsSync(join(filesPath, electionPackage.officialBallotsPath))
  ).toEqual(true);
  expect(
    existsSync(join(filesPath, assertDefined(electionPackage.testBallotsPath)))
  ).toEqual(true);

  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ElectionConfigured,
    'system',
    {
      disposition: 'success',
      newBallotHash: electionPackage.ballotHash,
      message: `Configured VxAdmin with the election package built from election definition ${electionId}.`,
    },
    undefined
  );
  const electionRecord = assertDefined(
    await apiClient.getCurrentElectionMetadata()
  );
  expect(electionRecord.electionDefinition.ballotHash).toEqual(
    electionPackage.ballotHash
  );
  expect(await apiClient.getSystemSettings()).toEqual(
    stateDefaultSystemSettings('DEMO')
  );

  expect(await api.getElectionInfo({ electionId })).toMatchObject({
    title: 'General Election',
  });
  await expect(api.finalizeElection({ electionId })).rejects.toThrow(
    'Election definition is finalized'
  );
  await expect(api.deleteElection({ electionId })).rejects.toThrow(
    'Cannot discard an election definition while VxAdmin is configured'
  );

  await apiClient.unconfigure();
  expect(await apiClient.getCurrentElectionMetadata()).toEqual(null);
  expect(await api.getCurrentInProgressElection()).toEqual(null);
  expect(existsSync(filesPath)).toEqual(false);
}, 60_000);

test('editing registered voter counts after finalize leaves the finalized election definition unchanged', async () => {
  const {
    apiClient,
    electionDefinitionApiClient: api,
    auth,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  (
    await api.updateParties({ electionId, newParties: [democrats] })
  ).unsafeUnwrap();
  const finalizedCount: RegisteredVoterCount = {
    total: 100,
    byParty: { [democrats.id]: 60 },
    nonpartisan: 40,
  };
  (
    await api.updateRegisteredVoterCounts({
      electionId,
      precincts: [
        { precinctId: 'precinct-1', registeredVoterCounts: finalizedCount },
      ],
    })
  ).unsafeUnwrap();
  await api.finalizeElection({ electionId });
  const electionPackage = await waitForElectionPackage(api, electionId);
  assert(electionPackage?.status === 'succeeded');

  const editedCount: RegisteredVoterCount = {
    total: 90,
    byParty: { [democrats.id]: 70 },
    nonpartisan: 20,
  };
  (
    await apiClient.updateRegisteredVoterCountsAfterConfiguration({
      precincts: [
        { precinctId: 'precinct-1', registeredVoterCounts: editedCount },
      ],
    })
  ).unsafeUnwrap();

  expect(await apiClient.getRegisteredVoterCounts()).toEqual({
    'precinct-1': editedCount,
  });
  expect(await api.getRegisteredVoterCounts({ electionId })).toEqual({
    'precinct-1': finalizedCount,
  });
}, 60_000);

test('finalize rejects an election definition that is not ready', async () => {
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);

  const electionId = await createElectionWithDistrict(api);
  await expect(api.finalizeElection({ electionId })).rejects.toThrow(
    'Election info is incomplete'
  );
  (
    await api.updateElectionInfo({
      ...(await api.getElectionInfo({ electionId })),
      title: 'General Election',
      jurisdictionName: 'Demo County',
    })
  ).unsafeUnwrap();
  await expect(api.finalizeElection({ electionId })).rejects.toThrow(
    'Election definition has no ballot styles'
  );
  expect(await api.getFinalizeBlocker({ electionId })).toEqual({
    title: 'Ballots Incomplete',
    message:
      'VxAdmin will create ballot styles for your election once you have created districts, precincts, and contests.',
  });

  (
    await api.createPrecinct({
      electionId,
      newPrecinct: {
        id: 'precinct-1',
        name: 'Precinct 1',
        districtIds: ['district-1'],
      },
    })
  ).unsafeUnwrap();
  (await api.createContest({ electionId, newContest: measure })).unsafeUnwrap();
  await expect(api.finalizeElection({ electionId })).rejects.toThrow(
    'Absentee polling places must cover every precinct for central scanning'
  );

  (
    await api.createPrecinct({
      electionId,
      newPrecinct: {
        id: 'precinct-2',
        name: 'Precinct 2',
        districtIds: ['district-1'],
      },
    })
  ).unsafeUnwrap();
  (
    await api.updateRegisteredVoterCounts({
      electionId,
      precincts: [
        { precinctId: 'precinct-2', registeredVoterCounts: { total: 100 } },
      ],
    })
  ).unsafeUnwrap();
  await expect(api.finalizeElection({ electionId })).rejects.toThrow(
    'Registered voter counts must be provided for all precincts and splits or none'
  );
  expect(await api.getElectionPackageRenderingStatus({ electionId })).toEqual(
    null
  );
});

async function setPrecinct1RegisteredVoterCount(
  api: ReturnType<typeof buildTestEnvironment>['electionDefinitionApiClient'],
  electionId: string,
  registeredVoterCounts: RegisteredVoterCount
) {
  (
    await api.updateRegisteredVoterCounts({
      electionId,
      precincts: [{ precinctId: 'precinct-1', registeredVoterCounts }],
    })
  ).unsafeUnwrap();
}

test('finalize rejects a party breakdown missing a party with a ballot style in the election', async () => {
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  (
    await api.updateElectionInfo({
      ...(await api.getElectionInfo({ electionId })),
      type: 'primary',
      primaryType: 'closed',
    })
  ).unsafeUnwrap();
  (
    await api.updateParties({ electionId, newParties: [democrats] })
  ).unsafeUnwrap();
  (
    await api.updateContest({
      electionId,
      updatedContest: { ...mayor, partyId: democrats.id },
    })
  ).unsafeUnwrap();
  await setPrecinct1RegisteredVoterCount(api, electionId, {
    total: 100,
    byParty: {},
    nonpartisan: 100,
  });

  await expect(api.finalizeElection({ electionId })).rejects.toThrow(
    'Registered voter counts by party must include every party with a ballot style in the election, or every party in a combined ballot primary'
  );
  expect(await api.getElectionPackageRenderingStatus({ electionId })).toEqual(
    null
  );
});

test('a failed build deletes its partial output and returns the election definition to editing', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    logger,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  const outputPath = join(
    workspace.store.getElectionDefinitionFilesPath(),
    electionId
  );
  vi.mocked(renderElectionPackageAndBallots).mockImplementationOnce(() => {
    mkdirSync(outputPath, { recursive: true });
    writeFileSync(join(outputPath, 'official-ballots.zip'), '');
    return Promise.reject(new Error('ENOSPC: no space left on device'));
  });

  saveAudioClipsForAllStrings(workspace, electionId);
  await api.finalizeElection({ electionId });
  expect(await waitForElectionPackage(api, electionId)).toEqual({
    status: 'failed',
    error:
      'An unexpected error occurred. Finalize the election again to retry.',
  });
  expect(existsSync(outputPath)).toEqual(false);
  expect(
    readdirSync(workspace.store.getElectionDefinitionScratchPath())
  ).toEqual([]);
  expect(
    workspace.store.electionDefinition.isElectionEditable(electionId)
  ).toEqual(true);
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ElectionDefinitionElectionPackageBuilt,
    'system',
    {
      message: `Error building the election package for election definition ${electionId}: ENOSPC: no space left on device`,
      disposition: 'failure',
    }
  );
});

test('finalize skips the absentee polling place check when polling places are generated', async () => {
  vi.mocked(getStateFeaturesConfig).mockReturnValue({
    ...stateFeatureConfigs.DEMO,
    EDIT_POLLING_PLACES: false,
  });
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api, {
    withAbsenteePollingPlace: false,
  });
  vi.mocked(renderElectionPackageAndBallots).mockRejectedValueOnce(
    new Error('not rendered')
  );

  await api.finalizeElection({ electionId });
  expect(await waitForElectionPackage(api, electionId)).toEqual({
    status: 'failed',
    error:
      'An unexpected error occurred. Finalize the election again to retry.',
  });
});

test('election package includes a generated straight party contest when the state supports straight party voting', async () => {
  vi.mocked(getStateFeaturesConfig).mockReturnValue({
    ...stateFeatureConfigs.DEMO,
    STRAIGHT_PARTY_VOTING: true,
  });
  const {
    electionDefinitionApiClient: api,
    auth,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  (
    await api.updateParties({ electionId, newParties: [democrats] })
  ).unsafeUnwrap();
  const expectedContest: StraightPartyContest = {
    id: `${electionId}-straight-party-contest`,
    type: 'straight-party',
    title: 'Straight Party Ticket',
    districtId: 'district-1',
    optionIds: [democrats.id],
  };

  expect(await api.listContests({ electionId })).toEqual([
    expectedContest,
    mayor,
    measure,
  ]);
  await api.reorderContests({
    electionId,
    contestIds: [expectedContest.id, measure.id, mayor.id],
  });
  expect(await api.listContests({ electionId })).toEqual([
    expectedContest,
    measure,
    mayor,
  ]);

  vi.mocked(renderBallotPreview).mockResolvedValueOnce(
    err({ error: 'contestTooLong', contest: measure })
  );
  expect(
    await api.getBallotPreviewPdf({
      electionId,
      precinctId: 'precinct-1',
      ballotStyleId: '1_en',
      ballotType: BallotType.Precinct,
      ballotMode: 'official',
    })
  ).toEqual(err({ error: 'contestTooLong', contest: measure }));
  expect(
    vi.mocked(renderBallotPreview).mock.lastCall![0].election.contests[0]
  ).toEqual(expectedContest);

  vi.mocked(renderElectionPackageAndBallots).mockRejectedValueOnce(
    new Error('not rendered')
  );
  saveAudioClipsForAllStrings(workspace, electionId);
  await api.finalizeElection({ electionId });
  await waitForElectionPackage(api, electionId);
  expect(
    vi.mocked(renderElectionPackageAndBallots).mock.lastCall![1].election
      .contests[0]
  ).toEqual(expectedContest);
});

test('translations include the default polling places when the state does not support editing them', async () => {
  vi.mocked(getStateFeaturesConfig).mockReturnValue({
    ...stateFeatureConfigs.DEMO,
    EDIT_POLLING_PLACES: false,
  });
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api, {
    withAbsenteePollingPlace: false,
  });
  (
    await api.updateElectionInfo({
      ...(await api.getElectionInfo({ electionId })),
      languageCodes: [LanguageCode.ENGLISH, LanguageCode.SPANISH],
    })
  ).unsafeUnwrap();

  const translations = await api.getTranslations({
    electionId,
    languageCode: LanguageCode.SPANISH,
  });
  expect(
    translations.filter(({ key }) => key.startsWith('pollingPlaceName:'))
  ).toEqual([
    {
      key: 'pollingPlaceName:precinct-1-polling-place',
      context: 'Polling Place Name',
      englishText: 'Precinct 1',
      translatedText: undefined,
    },
    {
      key: `pollingPlaceName:${electionId}-central-scanning`,
      context: 'Polling Place Name',
      englishText: 'Central Scanning',
      translatedText: undefined,
    },
    {
      key: `pollingPlaceName:${electionId}-early-voting`,
      context: 'Polling Place Name',
      englishText: 'Early Voting',
      translatedText: undefined,
    },
  ]);
});
test('election package uses the saved translations', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  const electionInfo = await api.getElectionInfo({ electionId });
  (
    await api.updateElectionInfo({
      ...electionInfo,
      title: 'General Election',
      languageCodes: [LanguageCode.ENGLISH, LanguageCode.SPANISH],
    })
  ).unsafeUnwrap();
  const strings = await api.getTranslations({
    electionId,
    languageCode: LanguageCode.SPANISH,
  });
  workspace.store.electionDefinition.updateTranslations(
    electionId,
    LanguageCode.SPANISH,
    strings.map((string) => ({
      ...string,
      translatedText:
        string.key === 'electionTitle'
          ? 'Elección General'
          : `es: ${string.englishText}`,
    }))
  );

  saveAudioClipsForAllStrings(workspace, electionId);
  await api.finalizeElection({ electionId });
  const electionPackage = await waitForElectionPackage(api, electionId);
  assert(electionPackage?.status === 'succeeded');

  const { electionPackage: parsedPackage } = (
    await readElectionPackageFromFile(
      assertDefined(
        workspace.store.getElectionPackageFilePath(
          assertDefined(workspace.store.getCurrentElectionId())
        )
      )
    )
  ).unsafeUnwrap();
  expect(parsedPackage.uiStrings?.[LanguageCode.SPANISH]).toMatchObject({
    electionTitle: 'Elección General',
    contestTitle: { mayor: 'es: Mayor' },
  });
}, 60_000);

test('election package includes the saved audio clips', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);

  saveAudioClipsForAllStrings(workspace, electionId);
  await api.finalizeElection({ electionId });
  const electionPackage = await waitForElectionPackage(api, electionId);
  assert(electionPackage?.status === 'succeeded');

  const packagePath = assertDefined(
    workspace.store.getElectionPackageFilePath(
      assertDefined(workspace.store.getCurrentElectionId())
    )
  );
  const { electionPackage: parsedPackage } = (
    await readElectionPackageFromFile(packagePath)
  ).unsafeUnwrap();
  expect(parsedPackage.uiStringAudioIds).toMatchObject({
    en: {
      contestTitle: { mayor: ['contestTitle:mayor'] },
      electionTitle: ['electionTitle'],
    },
  });
  const audioClipsEntry = find(
    getEntries(await openZip(readFileSync(packagePath))),
    (entry) => entry.name === ElectionPackageFileName.AUDIO_CLIPS
  );
  expect((await readTextEntry(audioClipsEntry)).split('\n')).toContain(
    '{"dataBase64":"SUQzIGNsaXA=","id":"contestTitle:mayor","languageCode":"en"}'
  );
}, 60_000);

test('election package has no audio when the state does not support audio', async () => {
  vi.mocked(getStateFeaturesConfig).mockReturnValue({
    ...stateFeatureConfigs.DEMO,
    AUDIO_ENABLED: false,
  });
  const {
    electionDefinitionApiClient: api,
    auth,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);

  await api.finalizeElection({ electionId });
  const electionPackage = await waitForElectionPackage(api, electionId);
  assert(electionPackage?.status === 'succeeded');

  const entryNames = getEntries(
    await openZip(
      readFileSync(
        assertDefined(
          workspace.store.getElectionPackageFilePath(
            assertDefined(workspace.store.getCurrentElectionId())
          )
        )
      )
    )
  ).map((entry) => entry.name);
  expect(entryNames).not.toContain(ElectionPackageFileName.AUDIO_IDS);
  expect(entryNames).not.toContain(ElectionPackageFileName.AUDIO_CLIPS);
}, 60_000);

test('finalize rejects straight party voting when no district covers every precinct', async () => {
  vi.mocked(getStateFeaturesConfig).mockReturnValue({
    ...stateFeatureConfigs.DEMO,
    STRAIGHT_PARTY_VOTING: true,
  });
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  (
    await api.updateDistricts({
      electionId,
      newDistricts: [{ id: 'district-2', name: 'District 2' }],
    })
  ).unsafeUnwrap();
  (
    await api.createPrecinct({
      electionId,
      newPrecinct: {
        id: 'precinct-2',
        name: 'Precinct 2',
        districtIds: ['district-2'],
      },
    })
  ).unsafeUnwrap();
  (
    await api.createContest({
      electionId,
      newContest: {
        ...measure,
        id: 'measure-2',
        title: 'Measure 2',
        districtId: 'district-2',
        options: [
          { id: 'measure-2-yes', label: 'Yes' },
          { id: 'measure-2-no', label: 'No' },
        ],
      },
    })
  ).unsafeUnwrap();
  (
    await api.setPollingPlace({
      electionId,
      place: {
        id: 'absentee-place',
        name: 'Town Hall',
        type: 'absentee',
        precincts: {
          'precinct-1': { type: 'whole' },
          'precinct-2': { type: 'whole' },
        },
      },
    })
  ).unsafeUnwrap();

  await suppressingConsoleOutput(async () => {
    await expect(api.finalizeElection({ electionId })).rejects.toThrow(
      'A straight party contest needs a district that covers every precinct'
    );
  });
  expect(await api.getElectionPackageRenderingStatus({ electionId })).toEqual(
    null
  );
});

test('a failed election package build returns the election definition to editing, and it can be finalized again', async () => {
  const {
    apiClient,
    electionDefinitionApiClient: api,
    auth,
    logger,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  vi.mocked(renderElectionPackageAndBallots).mockRejectedValueOnce(
    new Error('Contest is too long')
  );

  saveAudioClipsForAllStrings(workspace, electionId);
  await api.finalizeElection({ electionId });
  expect(await waitForElectionPackage(api, electionId)).toEqual({
    status: 'failed',
    error:
      'An unexpected error occurred. Finalize the election again to retry.',
  });
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ElectionDefinitionElectionPackageBuilt,
    'system',
    {
      message: `Error building the election package for election definition ${electionId}: Contest is too long`,
      disposition: 'failure',
    }
  );
  await api.updateBallotLayoutSettings({
    electionId,
    paperSize: HmpbBallotPaperSize.Legal,
    compact: false,
  });

  const staleBallotsPath = join(
    workspace.store.getElectionDefinitionFilesPath(),
    electionId,
    'official-ballots-stale.zip'
  );
  mkdirSync(dirname(staleBallotsPath), { recursive: true });
  writeFileSync(staleBallotsPath, 'stale');
  vi.mocked(renderElectionPackageAndBallots).mockResolvedValueOnce({
    electionDefinition,
    electionPackageScratchPath: saveTmpFile('not a zip', '.zip'),
    officialBallotsPath: `${electionId}/official-ballots.zip`,
  });
  await api.finalizeElection({ electionId });
  expect(await waitForElectionPackage(api, electionId)).toEqual({
    status: 'failed',
    error:
      'An unexpected error occurred. Finalize the election again to retry.',
  });
  expect(logger.log).toHaveBeenCalledWith(
    LogEventId.ElectionDefinitionElectionPackageBuilt,
    'system',
    {
      message: `Error building the election package for election definition ${electionId}: VxAdmin could not be configured with the election package (invalid-zip).`,
      disposition: 'failure',
    }
  );
  expect(await apiClient.getCurrentElectionMetadata()).toEqual(null);
  expect(existsSync(staleBallotsPath)).toEqual(false);
});

test('a build that fails after configuring VxAdmin still records the election package and keeps the definition finalized', async () => {
  const {
    apiClient,
    electionDefinitionApiClient: api,
    auth,
    logger,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  vi.mocked(logger.log).mockImplementation((eventId) =>
    eventId === LogEventId.ElectionConfigured
      ? Promise.reject(new Error('Logging failed'))
      : Promise.resolve()
  );

  saveAudioClipsForAllStrings(workspace, electionId);
  await api.finalizeElection({ electionId });
  expect(await waitForElectionPackage(api, electionId)).toEqual(
    expect.objectContaining({ status: 'succeeded' })
  );
  vi.mocked(logger.log).mockReset();
  expect(await apiClient.getCurrentElectionMetadata()).not.toEqual(null);
  expect(
    workspace.store.electionDefinition.isElectionEditable(electionId)
  ).toEqual(false);
}, 60_000);

test('an election definition cannot be finalized while VxAdmin is configured from a USB drive', async () => {
  const {
    apiClient,
    electionDefinitionApiClient: api,
    auth,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  await configureMachine(apiClient, auth, electionDefinition);
  await expect(api.finalizeElection({ electionId })).rejects.toThrow(
    'Cannot finalize an election definition while VxAdmin is configured'
  );
});

test('an election definition cannot be discarded while its election package is being built', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  const render = deferred<ElectionPackageAndBallotsOutput>();
  vi.mocked(renderElectionPackageAndBallots).mockReturnValueOnce(
    render.promise
  );

  saveAudioClipsForAllStrings(workspace, electionId);
  await api.finalizeElection({ electionId });
  expect(await api.getElectionPackageRenderingStatus({ electionId })).toEqual({
    status: 'building',
  });
  await expect(api.deleteElection({ electionId })).rejects.toThrow(
    'Cannot discard an election definition while its election package is being built'
  );

  await vi.waitFor(() =>
    expect(vi.mocked(renderElectionPackageAndBallots)).toHaveBeenCalled()
  );
  render.reject(new Error('stopped'));
  await waitForElectionPackage(api, electionId);
  await api.deleteElection({ electionId });
  expect(await api.getCurrentInProgressElection()).toEqual(null);
});

test('VxAdmin cannot be configured from a USB drive while an election definition is being finalized', async () => {
  const {
    apiClient,
    electionDefinitionApiClient: api,
    auth,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  const render = deferred<ElectionPackageAndBallotsOutput>();
  vi.mocked(renderElectionPackageAndBallots).mockReturnValueOnce(
    render.promise
  );
  saveAudioClipsForAllStrings(workspace, electionId);
  await api.finalizeElection({ electionId });
  await vi.waitFor(() =>
    expect(vi.mocked(renderElectionPackageAndBallots)).toHaveBeenCalled()
  );

  const electionFilePath = saveTmpFile(
    await createElectionPackageZipArchive({ electionDefinition }),
    '.zip'
  );
  await suppressingConsoleOutput(() =>
    expect(apiClient.configure({ electionFilePath })).rejects.toThrow(
      'Cannot configure VxAdmin while an election definition is being finalized'
    )
  );
  await suppressingConsoleOutput(() =>
    expect(apiClient.unconfigure()).rejects.toThrow(
      'Cannot unconfigure VxAdmin while an election definition is being finalized'
    )
  );
  expect(await apiClient.getCurrentElectionMetadata()).toEqual(null);

  render.reject(new Error('stopped'));
  await waitForElectionPackage(api, electionId);
});

test('getElectionPackageRenderingStatus rejects an unknown election definition', async () => {
  const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  await api.createInProgressElection();
  await expect(
    api.getElectionPackageRenderingStatus({ electionId: 'missing' })
  ).rejects.toThrow('Election definition not found');
});

test('saveElectionPackageBallots saves the built official and test ballot zips to the USB drive', async () => {
  const {
    apiClient,
    electionDefinitionApiClient: api,
    auth,
    logger,
    usbPlatform,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  await expect(
    api.saveElectionPackageBallots({
      electionId,
      ballotMode: 'official',
      filename: 'official-ballots.zip',
    })
  ).rejects.toThrow('Election package has not been built');

  saveAudioClipsForAllStrings(workspace, electionId);
  await api.finalizeElection({ electionId });
  const electionPackage = await waitForElectionPackage(api, electionId);
  assert(electionPackage?.status === 'succeeded');
  const filesPath = workspace.store.getElectionDefinitionFilesPath();
  expect(electionPackage.ballotFilesAvailable).toEqual(true);

  expect(
    await api.saveElectionPackageBallots({
      electionId,
      ballotMode: 'official',
      filename: 'official-ballots.zip',
    })
  ).toEqual(err({ type: 'missing-usb-drive', message: 'No USB drive found' }));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.FileSaved,
    {
      message: `Failed to save official ballots for election definition ${electionId} to official-ballots.zip on the USB drive.`,
      disposition: 'failure',
      path: 'official-ballots.zip',
    }
  );

  await attachUsbDrive(apiClient, usbPlatform);
  for (const [ballotMode, storedPath] of [
    ['official', electionPackage.officialBallotsPath],
    ['test', assertDefined(electionPackage.testBallotsPath)],
  ] as const) {
    const filename = `${ballotMode}/ballots?.zip`;
    const [savedPath] = (
      await api.saveElectionPackageBallots({
        electionId,
        ballotMode,
        filename,
      })
    ).unsafeUnwrap();
    expect(savedPath).toMatch(new RegExp(`/${ballotMode}_ballots_\\.zip$`));
    expect(readFileSync(assertDefined(savedPath))).toEqual(
      readFileSync(join(filesPath, storedPath))
    );
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.FileSaved,
      {
        message: `Saved ${ballotMode} ballots for election definition ${electionId} to ${ballotMode}_ballots_.zip on the USB drive.`,
        disposition: 'success',
        path: `${ballotMode}_ballots_.zip`,
      }
    );
  }

  rmSync(join(filesPath, electionPackage.officialBallotsPath));
  expect(
    await api.saveElectionPackageBallots({
      electionId,
      ballotMode: 'official',
      filename: 'official-ballots.zip',
    })
  ).toEqual(err(expect.objectContaining({ type: 'file-system-error' })));
  expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
    LogEventId.FileSaved,
    expect.objectContaining({ disposition: 'failure' })
  );
}, 60_000);

test('saveElectionPackageBallots rejects ballots the election package does not have', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  const packagePath = join(
    workspace.store.getElectionDefinitionFilesPath(),
    'election-package.zip'
  );
  mkdirSync(dirname(packagePath), { recursive: true });
  writeFileSync(
    packagePath,
    await createElectionPackageZipArchive({ electionDefinition })
  );
  vi.mocked(renderElectionPackageAndBallots).mockResolvedValueOnce({
    electionDefinition,
    electionPackageScratchPath: packagePath,
    officialBallotsPath: 'official-ballots.zip',
  });
  saveAudioClipsForAllStrings(workspace, electionId);
  await api.finalizeElection({ electionId });
  await waitForElectionPackage(api, electionId);

  await expect(
    api.saveElectionPackageBallots({
      electionId,
      ballotMode: 'test',
      filename: 'test-ballots.zip',
    })
  ).rejects.toThrow('Election package has no test ballots');
});

test('getElectionPackageRenderingStatus reports whether the built ballot files are on this machine', async () => {
  const {
    electionDefinitionApiClient: api,
    auth,
    workspace,
  } = buildTestEnvironment();
  mockSystemAdministratorAuth(auth);
  const electionId = await createFinalizableElection(api);
  const filesPath = workspace.store.getElectionDefinitionFilesPath();
  mkdirSync(filesPath, { recursive: true });
  const packagePath = join(filesPath, 'election-package.zip');
  writeFileSync(
    packagePath,
    await createElectionPackageZipArchive({ electionDefinition })
  );
  vi.mocked(renderElectionPackageAndBallots).mockResolvedValueOnce({
    electionDefinition,
    electionPackageScratchPath: packagePath,
    officialBallotsPath: 'official-ballots.zip',
  });
  saveAudioClipsForAllStrings(workspace, electionId);
  await api.finalizeElection({ electionId });
  await waitForElectionPackage(api, electionId);

  expect(await api.getElectionPackageRenderingStatus({ electionId })).toEqual({
    status: 'succeeded',
    ballotHash: electionDefinition.ballotHash,
    officialBallotsPath: 'official-ballots.zip',
    ballotFilesAvailable: false,
  });

  writeFileSync(join(filesPath, 'official-ballots.zip'), '');
  expect(await api.getElectionPackageRenderingStatus({ electionId })).toEqual(
    expect.objectContaining({ ballotFilesAvailable: true })
  );
});

describe('createInProgressElectionFromFile', () => {
  const customSystemSettings: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    enableEarlyVoting: true,
  };

  async function savePackage(): Promise<string> {
    return saveTmpFile(
      await createElectionPackageZipArchive({
        electionDefinition,
        systemSettings: customSystemSettings,
      }),
      '.zip'
    );
  }

  test('clones an election package with new IDs and its system settings', async () => {
    const {
      electionDefinitionApiClient: api,
      auth,
      logger,
      workspace,
    } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);
    const { election } = electionDefinition;
    const filePath = await savePackage();

    const electionId = (
      await api.createInProgressElectionFromFile({ filePath })
    ).unsafeUnwrap();
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.ElectionDefinitionCreated,
      {
        message: `Created election definition ${electionId} from ${filePath}.`,
        disposition: 'success',
      }
    );
    expect(electionId).not.toEqual(election.id);
    expect(await api.getElectionInfo({ electionId })).toEqual({
      electionId,
      type: election.type,
      primaryType: null,
      date: election.date,
      title: election.title,
      state: election.state,
      jurisdictionName: election.jurisdiction.name,
      seal: election.seal,
      languageCodes: [LanguageCode.ENGLISH],
    });
    expect(
      workspace.store.electionDefinition.getSystemSettings(electionId)
    ).toEqual(customSystemSettings);
    expect(
      workspace.store.electionDefinition.getBallotTemplateId(electionId)
    ).toEqual('VxDefaultBallot');

    const districts = await api.listDistricts({ electionId });
    expect(districts.map((d) => d.name).sort()).toEqual(
      election.districts.map((d) => d.name).sort()
    );
    expect(districts.map((d) => d.id)).not.toContain(election.districts[0]!.id);
    expect(await api.listPrecincts({ electionId })).toHaveLength(
      election.precincts.length
    );
    expect(await api.listParties({ electionId })).toHaveLength(
      election.parties.length
    );
    const contests = await api.listContests({ electionId });
    expect(contests.map((c) => c.title).sort()).toEqual(
      election.contests.map((c) => c.title).sort()
    );
    expect(await api.listPollingPlaces({ electionId })).toHaveLength(
      election.pollingPlaces.length
    );
    expect(await api.getBallotLayoutSettings({ electionId })).toEqual({
      paperSize: election.ballotLayout.paperSize,
      compact: false,
    });
    expect(await api.listBallotStyles({ electionId })).not.toHaveLength(0);
  });

  test('clones an election file with signature and the state default system settings', async () => {
    const {
      electionDefinitionApiClient: api,
      auth,
      workspace,
    } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);
    const election: Election = {
      ...electionDefinition.election,
      signature: { image: '<svg>signature</svg>', caption: 'Clerk' },
    };
    const filePath = saveTmpFile(JSON.stringify(election), '.json');

    const electionId = (
      await api.createInProgressElectionFromFile({ filePath })
    ).unsafeUnwrap();
    expect(await api.getElectionInfo({ electionId })).toMatchObject({
      signatureImage: '<svg>signature</svg>',
      signatureCaption: 'Clerk',
    });
    expect(
      workspace.store.electionDefinition.getSystemSettings(electionId)
    ).toEqual(stateDefaultSystemSettings('DEMO'));
  });

  test('clones an election file with test lab system settings on SLI machines', async () => {
    vi.stubEnv('VX_MACHINE_STATE', 'SLI');
    const {
      electionDefinitionApiClient: api,
      auth,
      workspace,
    } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);
    const filePath = saveTmpFile(
      JSON.stringify(electionDefinition.election),
      '.json'
    );

    const electionId = (
      await api.createInProgressElectionFromFile({ filePath })
    ).unsafeUnwrap();
    expect(
      workspace.store.electionDefinition.getSystemSettings(electionId)
    ).toEqual(stateDefaultSystemSettings('SLI'));
  });

  test('keeps the source order of each contest type, with candidate contests first', async () => {
    const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);
    const { election } = electionDefinition;
    const ballotMeasure = find(election.contests, (c) => c.type === 'yesno');
    const measureFirstElection: Election = {
      ...election,
      contests: [
        ballotMeasure,
        ...election.contests.filter((c) => c !== ballotMeasure),
      ],
    };

    const electionId = (
      await api.createInProgressElectionFromFile({
        filePath: saveTmpFile(JSON.stringify(measureFirstElection), '.json'),
      })
    ).unsafeUnwrap();
    expect(
      (await api.listContests({ electionId })).map((contest) => contest.title)
    ).toEqual(
      [
        ...measureFirstElection.contests.filter((c) => c.type === 'candidate'),
        ...measureFirstElection.contests.filter((c) => c.type !== 'candidate'),
      ].map((contest) => contest.title)
    );
  });

  test('drops straight party contests, which are generated from the state instead', async () => {
    const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);
    const { election } = electionStraightPartyFixtures.readElectionDefinition();

    const electionId = (
      await api.createInProgressElectionFromFile({
        filePath: saveTmpFile(JSON.stringify(election), '.json'),
      })
    ).unsafeUnwrap();
    expect(await api.listContests({ electionId })).toHaveLength(
      election.contests.filter((contest) => contest.type !== 'straight-party')
        .length
    );
  });

  test('duplicates a combined ballot primary when the state supports it', async () => {
    vi.mocked(getStateFeaturesConfig).mockReturnValue({
      ...stateFeatureConfigs.DEMO,
      COMBINED_BALLOT_PRIMARIES: true,
    });
    const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);

    const electionId = (
      await api.createInProgressElectionFromFile({
        filePath: saveTmpFile(
          electionCombinedBallotPrimaryFixtures.readElectionDefinition()
            .electionData,
          '.json'
        ),
      })
    ).unsafeUnwrap();
    expect(await api.getElectionInfo({ electionId })).toMatchObject({
      type: 'primary',
      primaryType: 'combined',
    });
  });

  test('rejects invalid and unsupported files without creating an election definition', async () => {
    const {
      electionDefinitionApiClient: api,
      auth,
      logger,
    } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);

    const badJsonPath = saveTmpFile('{', '.json');
    expect(
      await api.createInProgressElectionFromFile({ filePath: badJsonPath })
    ).toEqual(err({ type: 'invalid-election-file' }));
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.ElectionDefinitionCreated,
      {
        message: `Error creating an election definition from ${badJsonPath}: invalid election definition file`,
        disposition: 'failure',
      }
    );

    const missingJsonPath = join(dirname(badJsonPath), 'missing.json');
    expect(
      await api.createInProgressElectionFromFile({ filePath: missingJsonPath })
    ).toEqual(err({ type: 'invalid-election-file' }));
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.ElectionDefinitionCreated,
      {
        message: `Error creating an election definition from ${missingJsonPath}: invalid election definition file`,
        disposition: 'failure',
      }
    );

    const badZipPath = saveTmpFile('not a zip', '.zip');
    expect(
      await api.createInProgressElectionFromFile({ filePath: badZipPath })
    ).toEqual(
      err({
        type: 'invalid-package',
        error: expect.objectContaining({ type: 'invalid-zip' }),
      })
    );
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.ElectionDefinitionCreated,
      {
        message: `Error creating an election definition from ${badZipPath}: invalid election package (invalid-zip)`,
        disposition: 'failure',
      }
    );

    await suppressingConsoleOutput(() =>
      expect(
        api.createInProgressElectionFromFile({
          filePath: saveTmpFile('text', '.txt'),
        })
      ).rejects.toThrow(
        'Only election package (.zip) and election (.json) files can be used to create an election'
      )
    );

    expect(
      await api.createInProgressElectionFromFile({
        filePath: saveTmpFile(
          electionCombinedBallotPrimaryFixtures.readElectionDefinition()
            .electionData,
          '.json'
        ),
      })
    ).toEqual(
      err({
        type: 'unsupported-election',
        message: 'Combined ballot primaries are not supported in this state.',
      })
    );

    expect(await api.getCurrentInProgressElection()).toEqual(null);
  });

  test.each<{
    description: string;
    edit: (election: Election) => Election;
    message: string;
  }>([
    {
      description: 'duplicate district names',
      edit: (election) => ({
        ...election,
        districts: election.districts.map((district, i) =>
          i === 1
            ? { ...district, name: election.districts[0]!.name }
            : district
        ),
      }),
      message: 'The election has more than one district named "District 1".',
    },
    {
      description: 'duplicate party names',
      edit: (election) => ({
        ...election,
        parties: election.parties.map((party, i) =>
          i === 1 ? { ...party, name: 'Federalist' } : party
        ),
      }),
      message: 'The election has more than one party named "Federalist".',
    },
    {
      description: 'duplicate party full names',
      edit: (election) => ({
        ...election,
        parties: election.parties.map((party, i) =>
          i === 1 ? { ...party, fullName: 'Federalist Party' } : party
        ),
      }),
      message:
        'The election has more than one party with the full name "Federalist Party".',
    },
    {
      description: 'duplicate party abbreviations',
      edit: (election) => ({
        ...election,
        parties: election.parties.map((party, i) =>
          i === 1 ? { ...party, abbrev: 'F' } : party
        ),
      }),
      message:
        'The election has more than one party with the abbreviation "F".',
    },
    {
      description: 'duplicate precinct names',
      edit: (election) => ({
        ...election,
        precincts: election.precincts.map((precinct, i) =>
          i === 2 ? { ...precinct, name: 'Center Springfield' } : precinct
        ),
      }),
      message:
        'The election has more than one precinct named "Center Springfield".',
    },
    {
      description: 'duplicate split names',
      edit: (election) => ({
        ...election,
        precincts: election.precincts.map((precinct) => {
          if (!hasSplits(precinct)) return precinct;
          const [first, second, ...rest] = precinct.splits;
          return {
            ...precinct,
            splits: [first!, { ...second!, name: first!.name }, ...rest],
          };
        }),
      }),
      message:
        'Precinct "North Springfield" has more than one split with the same name.',
    },
    {
      description: 'splits with the same districts',
      edit: (election) => ({
        ...election,
        precincts: [
          ...election.precincts,
          {
            id: 'precinct-without-ballot-style',
            name: 'East Springfield',
            splits: [
              { id: 'split-1', name: 'East 1', districtIds: ['district-1'] },
              { id: 'split-2', name: 'East 2', districtIds: ['district-1'] },
            ],
          },
        ],
      }),
      message:
        'Precinct "East Springfield" has more than one split with the same districts.',
    },
    {
      description: 'duplicate contests',
      edit: (election) => {
        const [first, second, ...rest] = election.contests;
        assert(first?.type === 'candidate' && second?.type === 'candidate');
        return {
          ...election,
          contests: [
            first,
            { ...first, id: second.id, candidates: second.candidates },
            ...rest,
          ],
        };
      },
      message:
        'The election has more than one contest titled "President and Vice-President" in the same district.',
    },
    {
      description: 'duplicate candidates',
      edit: (election) => {
        const [first, ...rest] = election.contests;
        assert(first?.type === 'candidate');
        const [candidate, other, ...otherCandidates] = first.candidates;
        return {
          ...election,
          contests: [
            {
              ...first,
              candidates: [
                candidate!,
                { ...other!, name: candidate!.name },
                ...otherCandidates,
              ],
            },
            ...rest,
          ],
        };
      },
      message:
        'Contest "President and Vice-President" has more than one candidate with the same name.',
    },
    {
      description: 'duplicate ballot measure options',
      edit: (election) => ({
        ...election,
        contests: election.contests.map((contest) =>
          contest.id === 'judicial-robert-demergue' && contest.type === 'yesno'
            ? {
                ...contest,
                options: [
                  contest.options[0],
                  { ...contest.options[1], label: contest.options[0].label },
                ],
              }
            : contest
        ),
      }),
      message:
        'Ballot measure "Retain Robert Demergue as Chief Justice?" has more than one option with the same label.',
    },
    {
      description: 'duplicate polling place names',
      edit: (election) => ({
        ...election,
        pollingPlaces: election.pollingPlaces.map((place, i) =>
          i === 1 ? { ...place, name: 'Center Springfield' } : place
        ),
      }),
      message:
        'The election has more than one polling place named "Center Springfield".',
    },
    {
      description: 'a polling place that covers part of a precinct',
      edit: (election) => ({
        ...election,
        pollingPlaces: election.pollingPlaces.map((place, i) =>
          i === 1
            ? {
                ...place,
                precincts: { '21': { type: 'partial', splitIds: ['21-1'] } },
              }
            : place
        ),
      }),
      message:
        'Polling place "North Springfield" covers only part of a precinct, which VxAdmin doesn\'t support yet.',
    },
  ])(
    'rejects an election with $description without creating an election definition',
    async ({ edit, message }) => {
      const { electionDefinitionApiClient: api, auth } = buildTestEnvironment();
      mockSystemAdministratorAuth(auth);
      expect(
        await api.createInProgressElectionFromFile({
          filePath: saveTmpFile(
            JSON.stringify(edit(electionDefinition.election)),
            '.json'
          ),
        })
      ).toEqual(err({ type: 'invalid-election', message }));
      expect(await api.getCurrentInProgressElection()).toEqual(null);
    }
  );

  test('requires removable media in production, no election definition and no configured election', async () => {
    const {
      apiClient,
      electionDefinitionApiClient: api,
      auth,
      logger,
    } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);
    const filePath = saveTmpFile(
      JSON.stringify(electionDefinition.election),
      '.json'
    );

    vi.stubEnv('NODE_ENV', 'production');
    expect(await api.createInProgressElectionFromFile({ filePath })).toEqual(
      err({ type: 'file-not-on-usb-drive' })
    );
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.ElectionDefinitionCreated,
      {
        message: `Error creating an election definition from ${filePath}: file is not on the USB drive`,
        disposition: 'failure',
      }
    );
    vi.stubEnv('NODE_ENV', 'test');

    await api.createInProgressElection();
    await suppressingConsoleOutput(() =>
      expect(
        api.createInProgressElectionFromFile({ filePath })
      ).rejects.toThrow('An election definition already exists.')
    );
    const electionInfo = assertDefined(
      await api.getCurrentInProgressElection()
    );
    await api.deleteElection({ electionId: electionInfo.electionId });

    await configureMachine(apiClient, auth, electionDefinition);
    await suppressingConsoleOutput(() =>
      expect(
        api.createInProgressElectionFromFile({ filePath })
      ).rejects.toThrow(
        'Cannot create an election definition while an election is configured.'
      )
    );
  });
});

describe('viewing a configured election', () => {
  test('configuring from a USB drive adds the election to the election definition area as read-only', async () => {
    const {
      apiClient,
      electionDefinitionApiClient: api,
      auth,
      logger,
    } = buildTestEnvironment();
    const loadedElectionDefinition =
      electionFamousNames2021Fixtures.readElectionDefinition();
    const { election } = loadedElectionDefinition;
    await configureMachine(apiClient, auth, loadedElectionDefinition);
    expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
      LogEventId.ElectionDefinitionCreated,
      {
        message:
          'Added the configured election to the election definition area as read-only.',
        disposition: 'success',
      }
    );

    const electionId = election.id;
    expect(await api.getCurrentInProgressElection()).toMatchObject({
      electionId,
      title: election.title,
    });
    expect(await api.getElectionPackageRenderingStatus({ electionId })).toEqual(
      {
        status: 'loaded',
      }
    );
    expect(
      (await api.listDistricts({ electionId })).map((d) => d.id).sort()
    ).toEqual(election.districts.map((d) => d.id).sort());
    expect(
      (await api.listContests({ electionId })).map((c) => c.id).sort()
    ).toEqual(election.contests.map((c) => c.id).sort());
    expect(await api.listPollingPlaces({ electionId })).toHaveLength(
      election.pollingPlaces.length
    );

    await expect(
      api.updateBallotLayoutSettings({
        electionId,
        paperSize: HmpbBallotPaperSize.Legal,
        compact: false,
      })
    ).rejects.toThrow('Election definition is finalized');
    await expect(api.finalizeElection({ electionId })).rejects.toThrow(
      'Election definition is finalized'
    );
    await expect(api.deleteElection({ electionId })).rejects.toThrow(
      'Cannot discard an election definition while VxAdmin is configured'
    );

    await apiClient.unconfigure();
    expect(await api.getCurrentInProgressElection()).toEqual(null);
  });

  test('a configured combined ballot primary is added as a combined ballot primary', async () => {
    const {
      apiClient,
      electionDefinitionApiClient: api,
      auth,
    } = buildTestEnvironment();
    const loadedElectionDefinition =
      electionCombinedBallotPrimaryFixtures.readElectionDefinition();
    await configureMachine(apiClient, auth, loadedElectionDefinition);
    expect(
      await api.getElectionInfo({
        electionId: loadedElectionDefinition.election.id,
      })
    ).toMatchObject({ type: 'primary', primaryType: 'combined' });
  });

  test('a configured election keeps its straight party contest instead of generating one', async () => {
    vi.mocked(getStateFeaturesConfig).mockReturnValue({
      ...stateFeatureConfigs.DEMO,
      STRAIGHT_PARTY_VOTING: true,
    });
    const {
      apiClient,
      electionDefinitionApiClient: api,
      auth,
    } = buildTestEnvironment();
    const loadedElectionDefinition =
      electionStraightPartyFixtures.readElectionDefinition();
    const { election } = loadedElectionDefinition;
    await configureMachine(apiClient, auth, loadedElectionDefinition);
    const straightPartyContest = assertDefined(
      election.contests.find((contest) => contest.type === 'straight-party')
    );
    expect(
      (await api.listContests({ electionId: election.id })).filter(
        (contest) => contest.type === 'straight-party'
      )
    ).toEqual([straightPartyContest]);
  });

  test.each<{ description: string; election: Election; message: string }>([
    {
      description: 'duplicate district names',
      election: {
        ...electionDefinition.election,
        districts: [
          electionDefinition.election.districts[0]!,
          {
            ...electionDefinition.election.districts[1]!,
            name: electionDefinition.election.districts[0]!.name,
          },
          ...electionDefinition.election.districts.slice(2),
        ],
      },
      message: 'The election has more than one district named',
    },
    {
      description: 'polling places that cover only part of a precinct',
      election: {
        ...electionDefinition.election,
        pollingPlaces: [
          {
            id: 'partial-place',
            name: 'Partial Place',
            type: 'absentee',
            precincts: { '21': { type: 'partial', splitIds: ['21-1'] } },
          },
        ],
      },
      message: 'covers only part of a precinct',
    },
  ])(
    'a configured election with $description is not added to the election definition area',
    async ({ election, message }) => {
      const {
        apiClient,
        electionDefinitionApiClient: api,
        auth,
        logger,
      } = buildTestEnvironment();
      await configureMachine(apiClient, auth, asElectionDefinition(election));
      expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
        LogEventId.ElectionDefinitionCreated,
        {
          message: expect.stringContaining(
            "The configured election can't be viewed in the election definition area"
          ),
          disposition: 'failure',
        }
      );
      expect(logger.logAsCurrentRole).toHaveBeenCalledWith(
        LogEventId.ElectionDefinitionCreated,
        expect.objectContaining({ message: expect.stringContaining(message) })
      );
      expect(await api.getCurrentInProgressElection()).toEqual(null);
    }
  );

  test('a configured election is not added when election definition is disabled', async () => {
    const { apiClient, auth, workspace } = buildTestEnvironment();
    featureFlagMock.resetFeatureFlags();
    await configureMachine(apiClient, auth, electionDefinition);
    expect(workspace.store.electionDefinition.getElectionInfo()).toEqual(
      undefined
    );
  });
});

describe('ElectionDefinitionStore.getElection() sets primaryType', () => {
  async function createElection(partial: {
    primaryType: PrimaryElectionType | null;
    type: ElectionType;
  }) {
    const env = buildTestEnvironment();
    const api = env.electionDefinitionApiClient;
    const store = env.workspace.store.electionDefinition;
    mockSystemAdministratorAuth(env.auth);

    const electionId = await api.createInProgressElection();

    const precinctRes = await api.createPrecinct({
      electionId,
      newPrecinct: { id: 'precinct-1', name: 'Precinct 1', districtIds: [] },
    });
    precinctRes.unsafeUnwrap();

    const updateRes = await api.updateElectionInfo({
      ...partial,

      date: new DateWithoutTime('2022-01-01'),
      electionId,
      jurisdictionName: 'vx.test',
      languageCodes: [LanguageCode.ENGLISH],
      seal: 'seal',
      state: 'VX',
      title: `${partial.type} election`,
    });
    updateRes.unsafeUnwrap();

    return assertDefined(store.getElection(electionId)).election;
  }

  test('general election: sets to undefined', async () => {
    const election = await createElection({
      primaryType: null,
      type: 'general',
    });

    expect(election.primaryType).toBeUndefined();
  });

  test('combined primary election: sets to "combined"', async () => {
    vi.mocked(getStateFeaturesConfig).mockReturnValue({
      COMBINED_BALLOT_PRIMARIES: true,
    });

    const election = await createElection({
      primaryType: 'combined',
      type: 'primary',
    });

    expect(election.primaryType).toEqual<PrimaryElectionType>('combined');
  });

  test('closed primary election: sets to "closed"', async () => {
    const election = await createElection({
      primaryType: 'closed',
      type: 'primary',
    });

    expect(election.primaryType).toEqual<PrimaryElectionType>('closed');
  });
});

describe('readImageFile', () => {
  test('reads an image file of up to 5 MB, logging files it cannot read', async () => {
    const {
      electionDefinitionApiClient: api,
      auth,
      logger,
    } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);

    const contents = Buffer.from('<svg></svg>');
    expect(
      await api.readImageFile({ filePath: saveTmpFile(contents, '.svg') })
    ).toEqual(ok(contents));

    const tooLargePath = saveTmpFile(
      Buffer.alloc(5 * 1_000 * 1_000 + 1),
      '.png'
    );
    expect(await api.readImageFile({ filePath: tooLargePath })).toEqual(
      err({ type: 'file-too-large' })
    );
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.FileReadError,
      {
        message: `Error reading image file ${tooLargePath}: FileExceedsMaxSize`,
        disposition: 'failure',
      }
    );

    const directoryPath = dirname(tooLargePath);
    expect(await api.readImageFile({ filePath: directoryPath })).toEqual(
      err({ type: 'file-unreadable' })
    );
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.FileReadError,
      {
        message: `Error reading image file ${directoryPath}: NotRegularFile`,
        disposition: 'failure',
      }
    );
  });

  test('requires removable media in production', async () => {
    const {
      electionDefinitionApiClient: api,
      auth,
      logger,
    } = buildTestEnvironment();
    mockSystemAdministratorAuth(auth);
    const filePath = saveTmpFile('<svg></svg>', '.svg');

    vi.stubEnv('NODE_ENV', 'production');
    expect(await api.readImageFile({ filePath })).toEqual(
      err({ type: 'file-not-on-usb-drive' })
    );
    expect(logger.logAsCurrentRole).toHaveBeenLastCalledWith(
      LogEventId.FileReadError,
      {
        message: `Error reading image file ${filePath}: not on the USB drive`,
        disposition: 'failure',
      }
    );
    vi.stubEnv('NODE_ENV', 'test');
  });
});
