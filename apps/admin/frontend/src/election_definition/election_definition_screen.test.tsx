import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Buffer } from 'node:buffer';
import { userEvent } from '@testing-library/user-event';
import { createMemoryHistory } from 'history';
import { DateWithoutTime, deferred, err, ok } from '@votingworks/basics';
import type {
  ElectionImportError,
  ElectionPackageRenderingStatus,
} from '@votingworks/admin-backend';
import type {
  ElectionInfo,
  FinalizeBlocker,
  StateFeaturesConfig,
} from '@votingworks/election-definition-backend';
import { BooleanEnvironmentVariableName } from '@votingworks/utils';
import * as grout from '@votingworks/grout';
import {
  suppressingConsoleOutput,
  mockElectionManagerUser,
  mockKiosk,
  mockSessionExpiresAt,
  mockSystemAdministratorUser,
} from '@votingworks/test-utils';
import { mockUsbDriveStatus } from '@votingworks/ui';
import type { UsbDriveStatus } from '@votingworks/usb-drive';
import {
  type BallotStyle,
  BallotType,
  type CandidateContest,
  type DippedSmartCardAuth,
  type District,
  type Party,
  type PollingPlace,
  type Precinct,
  constructElectionKey,
  HmpbBallotPaperSize,
  LanguageCode,
} from '@votingworks/types';
import { screen, waitFor, within } from '../../test/react_testing_library.tsx';
import {
  eitherNeitherElectionDefinition,
  renderInAppContext,
} from '../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';
import { AppRoutes } from '../components/app_routes.tsx';
import {
  createQueryClient,
  type ElectionDefinitionApiClient,
  getCurrentElectionMetadata,
  getSystemSettings,
} from '../api.ts';
import { routerPaths } from '../router_paths.ts';

const featureFlagMock = vi.hoisted(() => {
  const { getFeatureFlagMock } = require('@votingworks/utils');
  return getFeatureFlagMock();
});
vi.mock('@votingworks/utils', async (importActual) => ({
  ...(await importActual()),
  isFeatureFlagEnabled: (flag: BooleanEnvironmentVariableName) =>
    featureFlagMock.isEnabled(flag),
}));

const systemAdministratorAuth: DippedSmartCardAuth.SystemAdministratorLoggedIn =
  {
    status: 'logged_in',
    user: mockSystemAdministratorUser(),
    sessionExpiresAt: mockSessionExpiresAt(),
    programmableCard: { status: 'no_card' },
  };

const electionManagerAuth: DippedSmartCardAuth.ElectionManagerLoggedIn = {
  status: 'logged_in',
  user: mockElectionManagerUser({
    electionKey: constructElectionKey(eitherNeitherElectionDefinition.election),
  }),
  sessionExpiresAt: mockSessionExpiresAt(),
};

const electionId = 'election-1';

const blankElectionInfo: ElectionInfo = {
  electionId,
  type: 'general',
  primaryType: null,
  date: new DateWithoutTime('2026-11-05'),
  title: '',
  state: 'DEMO',
  jurisdictionName: '',
  seal: '',
  languageCodes: [LanguageCode.ENGLISH],
};

const generalElectionInfo: ElectionInfo = {
  ...blankElectionInfo,
  title: 'General Election',
  jurisdictionName: 'Demo County',
  seal: '<svg>seal</svg>',
};

let apiMock: ApiMock;

beforeEach(() => {
  featureFlagMock.resetFeatureFlags();
  featureFlagMock.enableFeatureFlag(
    BooleanEnvironmentVariableName.ENABLE_ADMIN_ELECTION_DESIGN
  );
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
  window.kiosk = undefined;
});

function renderScreen(
  path: string = routerPaths.election,
  isElectionDefinitionEnabled = true,
  usbDriveStatus?: UsbDriveStatus
) {
  const history = createMemoryHistory({ initialEntries: [path] });
  renderInAppContext(<AppRoutes />, {
    apiMock,
    auth: systemAdministratorAuth,
    history,
    electionDefinition: null,
    isElectionDefinitionEnabled,
    usbDriveStatus,
  });
  return history;
}

function getNavItems(): Array<string | null> {
  return within(screen.getByRole('navigation'))
    .getAllByRole('button')
    .map((button) => button.textContent);
}

function getActiveNavItems(): Array<string | null> {
  return within(screen.getByRole('navigation'))
    .getAllByRole('button')
    .filter((button) => button.querySelector('[data-icon="chevron-right"]'))
    .map((button) => button.textContent);
}

function expectCurrentInProgressElection(electionInfo: ElectionInfo | null) {
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(electionInfo);
}

function expectElectionInfoQueries(
  electionInfo: ElectionInfo,
  stateFeatures: StateFeaturesConfig = {},
  electionPackage: ElectionPackageRenderingStatus | null = null
) {
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectOptionalRepeatedCallsWith({ electionId })
    .resolves(electionPackage);
  apiMock.electionDefinitionApiClient.getElectionInfo
    .expectCallWith({ electionId })
    .resolves(electionInfo);
  apiMock.electionDefinitionApiClient.getStateFeatures
    .expectCallWith({ electionId })
    .resolves(stateFeatures);
}

function expectNoElectionPackage() {
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectOptionalRepeatedCallsWith({ electionId })
    .resolves(null);
}

function expectStateFeatures(features: StateFeaturesConfig = {}) {
  apiMock.electionDefinitionApiClient.getStateFeatures
    .expectCallWith({ electionId })
    .resolves(features);
}

function expectFinalizeBlocker(finalizeBlocker: FinalizeBlocker | null = null) {
  apiMock.electionDefinitionApiClient.getFinalizeBlocker
    .expectCallWith({ electionId })
    .resolves(finalizeBlocker);
}

test('Create New Election… creates an election and opens Election Info', async () => {
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(null);
  const history = renderScreen(
    routerPaths.election,
    true,
    mockUsbDriveStatus('mounted')
  );

  apiMock.electionDefinitionApiClient.createInProgressElection
    .expectCallWith()
    .resolves(electionId);
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(blankElectionInfo);
  expectElectionInfoQueries(blankElectionInfo);
  await userEvent.click(await screen.findButton('Create New Election…'));

  await screen.findByRole('tab', { name: 'Election Info', selected: true });
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionInfo(electionId)
  );
  expect(getNavItems()).toEqual([
    'Back',
    'Definition',
    'Proof Ballots',
    'Finalize',
  ]);
  expect(await screen.findByLabelText('Title')).toBeEnabled();
  expect(screen.queryByText('Ballot Languages')).not.toBeInTheDocument();
  expect(screen.queryByText('Signature')).not.toBeInTheDocument();
  screen.getButton('Delete Election');

  await userEvent.type(screen.getByLabelText('Title'), 'Election');
  await userEvent.type(screen.getByLabelText('Jurisdiction'), 'Demo County');
  await userEvent.upload(
    screen.getByLabelText('Upload Seal Image'),
    new File(['<svg>seal</svg>'], 'seal.svg', { type: 'image/svg+xml' })
  );
  await screen.findByAltText('Upload preview');
  const updatedElectionInfo: ElectionInfo = {
    ...blankElectionInfo,
    title: 'Election',
    jurisdictionName: 'Demo County',
    seal: '<svg>seal</svg>',
  };
  apiMock.electionDefinitionApiClient.updateElectionInfo
    .expectCallWith(updatedElectionInfo)
    .resolves(ok());
  apiMock.electionDefinitionApiClient.getElectionInfo
    .expectCallWith({ electionId })
    .resolves(updatedElectionInfo);
  expectCurrentInProgressElection(updatedElectionInfo);
  await userEvent.click(screen.getButton('Save'));
  await screen.findButton('Edit');
});

test('in kiosk-browser, the seal image is picked from the USB drive', async () => {
  const kiosk = mockKiosk(vi.fn);
  window.kiosk = kiosk;
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  renderScreen(
    routerPaths.electionDefinitionInfo(electionId),
    true,
    mockUsbDriveStatus('mounted')
  );
  await userEvent.click(await screen.findButton('Edit'));

  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: ['/test-mount-point/new-seal.svg'],
  });
  apiMock.electionDefinitionApiClient.readImageFile
    .expectCallWith({ filePath: '/test-mount-point/new-seal.svg' })
    .resolves(ok(Buffer.from('<svg>new seal</svg>')));
  await userEvent.click(screen.getButton('Upload Seal Image'));
  await waitFor(() =>
    expect(screen.getByAltText('Upload preview')).toHaveAttribute(
      'src',
      `data:image/svg+xml;base64,${Buffer.from('<svg>new seal</svg>').toString(
        'base64'
      )}`
    )
  );
  expect(kiosk.showOpenDialog).toHaveBeenLastCalledWith({
    properties: ['openFile'],
    defaultPath: '/test-mount-point',
    filters: [{ name: '', extensions: ['svg', 'png', 'jpg', 'jpeg'] }],
  });
});

test('image uploads ask for a USB drive when none is inserted', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  const kiosk = mockKiosk(vi.fn);
  window.kiosk = kiosk;
  renderScreen(
    routerPaths.electionDefinitionInfo(electionId),
    true,
    mockUsbDriveStatus('no_drive')
  );
  await userEvent.click(await screen.findButton('Edit'));

  await userEvent.click(screen.getButton('Upload Seal Image'));
  const modal = await screen.findByRole('alertdialog');
  within(modal).getByRole('heading', { name: 'No USB Drive Detected' });
  within(modal).getByText('Insert a USB drive to upload an image.');
  await userEvent.click(within(modal).getButton('Cancel'));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(kiosk.showOpenDialog).not.toHaveBeenCalled();
});

test('the Districts tab edits the election districts', async () => {
  const district: District = { id: 'district-1', name: 'District 1' };
  const renamedDistrict: District = { ...district, name: 'District A' };
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));
  await screen.findButton('Edit');

  apiMock.electionDefinitionApiClient.listDistricts
    .expectCallWith({ electionId })
    .resolves([district]);
  await userEvent.click(screen.getByRole('tab', { name: 'Districts' }));
  await screen.findByRole('tab', { name: 'Districts', selected: true });
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionDistricts(electionId)
  );

  await userEvent.click(await screen.findButton('Edit Districts'));
  expect(history.location.pathname).toEqual(
    `${routerPaths.electionDefinitionDistricts(electionId)}/edit`
  );
  screen.getByRole('tab', { name: 'Districts', selected: true });
  const input = screen.getByDisplayValue('District 1');
  await userEvent.clear(input);
  await userEvent.type(input, renamedDistrict.name);

  apiMock.electionDefinitionApiClient.updateDistricts
    .expectCallWith({
      electionId,
      deletedDistrictIds: [],
      newDistricts: [],
      updatedDistricts: [renamedDistrict],
    })
    .resolves(ok());
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.electionDefinitionApiClient.getElectionInfo
    .expectCallWith({ electionId })
    .resolves(generalElectionInfo);
  apiMock.electionDefinitionApiClient.listDistricts
    .expectCallWith({ electionId })
    .resolves([renamedDistrict]);
  await userEvent.click(screen.getButton('Save'));

  await screen.findButton('Edit Districts');
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionDistricts(electionId)
  );
  screen.getByDisplayValue('District A');
});

test('the Precincts tab edits the election precincts', async () => {
  const district: District = { id: 'district-1', name: 'District 1' };
  const precinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    districtIds: [district.id],
  };
  const renamedPrecinct: Precinct = { ...precinct, name: 'Precinct A' };
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));
  await screen.findButton('Edit');

  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([precinct]);
  apiMock.electionDefinitionApiClient.listDistricts
    .expectCallWith({ electionId })
    .resolves([district]);
  await userEvent.click(screen.getByRole('tab', { name: 'Precincts' }));
  await screen.findByRole('heading', { name: 'Precinct Info' });
  screen.getByRole('tab', { name: 'Precincts', selected: true });
  const precinctPath = `${routerPaths.electionDefinitionPrecincts(
    electionId
  )}/${precinct.id}`;
  expect(history.location.pathname).toEqual(precinctPath);
  expect(screen.queryByLabelText('Registered Voters')).not.toBeInTheDocument();

  await userEvent.click(screen.getButton('Edit'));
  await screen.findByRole('heading', { name: 'Edit Precinct' });
  expect(history.location.pathname).toEqual(`${precinctPath}/edit`);
  screen.getByRole('tab', { name: 'Precincts', selected: true });
  const input = screen.getByLabelText('Name');
  await userEvent.clear(input);
  await userEvent.type(input, renamedPrecinct.name);

  apiMock.electionDefinitionApiClient.updatePrecinct
    .expectCallWith({
      electionId,
      updatedPrecinct: renamedPrecinct,
    })
    .resolves(ok());
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.electionDefinitionApiClient.getElectionInfo
    .expectCallWith({ electionId })
    .resolves(generalElectionInfo);
  apiMock.electionDefinitionApiClient.listDistricts
    .expectCallWith({ electionId })
    .resolves([district]);
  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([renamedPrecinct]);
  await userEvent.click(screen.getButton('Save'));

  await screen.findByRole('heading', { name: 'Precinct Info' });
  expect(history.location.pathname).toEqual(precinctPath);
  await screen.findByDisplayValue('Precinct A');
});

test('the Polling Places tab edits the election polling places', async () => {
  const precinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    districtIds: [],
  };
  const place: PollingPlace = {
    id: 'place-1',
    name: 'Town Hall',
    precincts: { [precinct.id]: { type: 'whole' } },
    type: 'election_day',
  };
  const renamedPlace: PollingPlace = { ...place, name: 'Library' };
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo, {
    EDIT_POLLING_PLACES: true,
  });
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));
  await screen.findButton('Edit');

  apiMock.electionDefinitionApiClient.listPollingPlaces
    .expectCallWith({ electionId })
    .resolves([place]);
  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([precinct]);
  await userEvent.click(screen.getByRole('tab', { name: 'Polling Places' }));
  await screen.findByRole('heading', { name: 'Polling Place Info' });
  screen.getByRole('tab', { name: 'Polling Places', selected: true });
  const placePath = `${routerPaths.electionDefinitionPollingPlaces(
    electionId
  )}/${place.id}`;
  expect(history.location.pathname).toEqual(placePath);

  await userEvent.click(screen.getButton('Edit'));
  await screen.findByRole('heading', { name: 'Edit Polling Place' });
  expect(history.location.pathname).toEqual(`${placePath}/edit`);
  const input = screen.getByLabelText('Name');
  await userEvent.clear(input);
  await userEvent.type(input, renamedPlace.name);

  apiMock.electionDefinitionApiClient.setPollingPlace
    .expectCallWith({ electionId, place: renamedPlace })
    .resolves(ok());
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.electionDefinitionApiClient.listPollingPlaces
    .expectCallWith({ electionId })
    .resolves([renamedPlace]);
  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([precinct]);
  await userEvent.click(screen.getButton('Save'));

  await screen.findByRole('heading', { name: 'Polling Place Info' });
  expect(history.location.pathname).toEqual(placePath);
  await screen.findByDisplayValue(renamedPlace.name);
});

test('there is no Polling Places tab without EDIT_POLLING_PLACES', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  const history = renderScreen(
    routerPaths.electionDefinitionPollingPlaces(electionId)
  );

  await screen.findButton('Edit');
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionInfo(electionId)
  );
  screen.getByRole('tab', { name: 'Precincts' });
  expect(
    screen.queryByRole('tab', { name: 'Polling Places' })
  ).not.toBeInTheDocument();
});

test('the Parties tab edits the election parties', async () => {
  const party: Party = {
    id: 'party-1',
    name: 'Democrat',
    fullName: 'Democratic Party',
    abbrev: 'D',
  };
  const editedParty: Party = { ...party, abbrev: 'DEM' };
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));
  await screen.findButton('Edit');

  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([party]);
  await userEvent.click(screen.getByRole('tab', { name: 'Parties' }));
  await screen.findByRole('tab', { name: 'Parties', selected: true });
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionParties(electionId)
  );

  await userEvent.click(await screen.findButton('Edit Parties'));
  expect(history.location.pathname).toEqual(
    `${routerPaths.electionDefinitionParties(electionId)}/edit`
  );
  screen.getByRole('tab', { name: 'Parties', selected: true });
  const input = screen.getByDisplayValue(party.abbrev);
  await userEvent.clear(input);
  await userEvent.type(input, editedParty.abbrev);

  apiMock.electionDefinitionApiClient.updateParties
    .expectCallWith({
      electionId,
      deletedPartyIds: [],
      newParties: [],
      updatedParties: [editedParty],
    })
    .resolves(ok());
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.electionDefinitionApiClient.getElectionInfo
    .expectCallWith({ electionId })
    .resolves(generalElectionInfo);
  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([editedParty]);
  await userEvent.click(screen.getButton('Save'));

  await screen.findButton('Edit Parties');
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionParties(electionId)
  );
  screen.getByDisplayValue(editedParty.abbrev);
});

test('the Registered Voters tab shows registered voter counts', async () => {
  const precinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    districtIds: [],
  };
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));
  await screen.findButton('Edit');

  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([]);
  apiMock.electionDefinitionApiClient.listBallotStyles
    .expectCallWith({ electionId })
    .resolves([]);
  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([precinct]);
  apiMock.electionDefinitionApiClient.getRegisteredVoterCounts
    .expectCallWith({ electionId })
    .resolves({ [precinct.id]: { total: 100 } });
  await userEvent.click(screen.getByRole('tab', { name: 'Registered Voters' }));
  await screen.findByRole('tab', { name: 'Registered Voters', selected: true });
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionRegisteredVoterCounts(electionId)
  );
  await screen.findByRole('rowheader', { name: precinct.name });
  screen.getButton('Edit Registered Voters');
  expect(
    screen.getAllByRole('columnheader').map((header) => header.textContent)
  ).toEqual(['Precinct', 'Total']);
  expect(
    screen.getByRole('spinbutton', { name: `${precinct.name} Total` })
  ).toHaveValue(100);
});

test('the Registered Voters tab shows registered voter counts by party in a primary', async () => {
  const primaryElectionInfo: ElectionInfo = {
    ...generalElectionInfo,
    type: 'primary',
  };
  const party: Party = {
    id: 'party-1',
    name: 'Democrat',
    fullName: 'Democratic Party',
    abbrev: 'D',
  };
  const precinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    districtIds: [],
  };
  expectCurrentInProgressElection(primaryElectionInfo);
  expectElectionInfoQueries(primaryElectionInfo, {
    REGISTERED_VOTER_COUNTS_BY_PARTY: true,
  });
  renderScreen(routerPaths.electionDefinitionInfo(electionId));
  await screen.findButton('Edit');

  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([party]);
  const ballotStyle: BallotStyle = {
    id: 'ballot-style-1',
    groupId: 'ballot-style-1',
    precincts: [precinct.id],
    districts: [],
    partyId: party.id,
    languages: [LanguageCode.ENGLISH],
  };
  apiMock.electionDefinitionApiClient.listBallotStyles
    .expectCallWith({ electionId })
    .resolves([ballotStyle]);
  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([precinct]);
  apiMock.electionDefinitionApiClient.getRegisteredVoterCounts
    .expectCallWith({ electionId })
    .resolves({ [precinct.id]: { total: 100, byParty: { [party.id]: 100 } } });
  await userEvent.click(screen.getByRole('tab', { name: 'Registered Voters' }));
  await screen.findByRole('rowheader', { name: precinct.name });
  expect(
    screen.getAllByRole('columnheader').map((header) => header.textContent)
  ).toEqual(['Precinct', party.name, 'Total']);
  expect(
    screen.getByRole('spinbutton', { name: `${precinct.name} ${party.name}` })
  ).toHaveValue(100);
});

test('there is no Registered Voters tab with DISABLE_REGISTERED_VOTER_COUNTS', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo, {
    DISABLE_REGISTERED_VOTER_COUNTS: true,
  });
  const history = renderScreen(
    routerPaths.electionDefinitionRegisteredVoterCounts(electionId)
  );

  await screen.findButton('Edit');
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionInfo(electionId)
  );
  screen.getByRole('tab', { name: 'Contests' });
  expect(
    screen.queryByRole('tab', { name: 'Registered Voters' })
  ).not.toBeInTheDocument();
});

test('the Contests tab edits the election contests', async () => {
  const district: District = { id: 'district-1', name: 'District 1' };
  const contest: CandidateContest = {
    id: 'contest-1',
    type: 'candidate',
    title: 'Mayor',
    districtId: district.id,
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
  const editedContest: CandidateContest = { ...contest, title: 'Governor' };
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));
  await screen.findButton('Edit');

  apiMock.electionDefinitionApiClient.listContests
    .expectCallWith({ electionId })
    .resolves([contest]);
  apiMock.electionDefinitionApiClient.listDistricts
    .expectCallWith({ electionId })
    .resolves([district]);
  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([]);
  await userEvent.click(screen.getByRole('tab', { name: 'Contests' }));
  await screen.findByRole('heading', { name: 'Contest Info' });
  screen.getByRole('tab', { name: 'Contests', selected: true });
  expect(history.location.pathname).toEqual(
    `${routerPaths.electionDefinitionContests(electionId)}/${contest.id}`
  );

  await userEvent.click(screen.getButton('Edit'));
  await screen.findByRole('heading', { name: 'Edit Contest' });
  screen.getByRole('tab', { name: 'Contests', selected: true });
  const titleInput = screen.getByLabelText('Title');
  await userEvent.clear(titleInput);
  await userEvent.type(titleInput, editedContest.title);

  apiMock.electionDefinitionApiClient.updateContest
    .expectCallWith({
      electionId,
      updatedContest: {
        ...editedContest,
        candidates: [
          {
            ...contest.candidates[0]!,
            middleName: undefined,
            designation: undefined,
            partyIds: undefined,
          },
        ],
      },
    })
    .resolves(ok());
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.electionDefinitionApiClient.getElectionInfo
    .expectCallWith({ electionId })
    .resolves(generalElectionInfo);
  apiMock.electionDefinitionApiClient.listContests
    .expectCallWith({ electionId })
    .resolves([editedContest]);
  apiMock.electionDefinitionApiClient.listDistricts
    .expectCallWith({ electionId })
    .resolves([district]);
  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([]);
  await userEvent.click(screen.getButton('Save'));

  await screen.findByRole('heading', { name: 'Contest Info' });
  expect(history.location.pathname).toEqual(
    `${routerPaths.electionDefinitionContests(electionId)}/${contest.id}`
  );
  expect(screen.getByLabelText('Title')).toHaveValue(editedContest.title);
  expect(screen.queryButton(/preview or edit audio/i)).not.toBeInTheDocument();
});

test('Proof Ballots lists ballot styles and edits the ballot layout in tabs', async () => {
  const precinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    districtIds: ['district-1'],
  };
  const ballotStyle: BallotStyle = {
    id: '1_en',
    groupId: '1',
    precincts: [precinct.id],
    districts: ['district-1'],
    languages: [LanguageCode.ENGLISH],
  };
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([precinct]);
  apiMock.electionDefinitionApiClient.listBallotStyles
    .expectCallWith({ electionId })
    .resolves([ballotStyle]);
  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([]);
  expectFinalizeBlocker();
  expectNoElectionPackage();
  const history = renderScreen(routerPaths.proofBallotsForElection(electionId));
  await screen.findByRole('heading', { name: 'Proof Ballots' });
  const table = await screen.findByRole('table');
  expect(history.location.pathname).toEqual(
    routerPaths.proofBallotsBallotStyles(electionId)
  );
  screen.getByRole('tab', { name: 'Ballot Styles', selected: true });
  expect(getNavItems()).toEqual([
    'Back',
    'Definition',
    'Proof Ballots',
    'Finalize',
  ]);
  expect(getActiveNavItems()).toEqual(['Proof Ballots']);
  within(table).getByRole('cell', { name: 'Precinct 1' });
  within(table).getByRole('cell', { name: '1_en' });
  within(table).getByRole('button', { name: 'View Ballot' });
  expect(screen.queryByText('Ballots Incomplete')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('radiogroup', { name: 'Paper Size' })
  ).not.toBeInTheDocument();

  apiMock.electionDefinitionApiClient.getBallotLayoutSettings
    .expectCallWith({ electionId })
    .resolves({ paperSize: HmpbBallotPaperSize.Letter, compact: false });
  await userEvent.click(screen.getByRole('tab', { name: 'Ballot Layout' }));
  await screen.findByRole('radiogroup', { name: 'Paper Size' });
  screen.getByRole('tab', { name: 'Ballot Layout', selected: true });
  expect(getActiveNavItems()).toEqual(['Proof Ballots']);
  expect(history.location.pathname).toEqual(
    routerPaths.proofBallotsBallotLayout(electionId)
  );
  expect(screen.queryByRole('table')).not.toBeInTheDocument();

  await userEvent.click(screen.getButton('Edit'));
  await userEvent.click(screen.getByLabelText('8.5 x 14 inches (Legal)'));
  await userEvent.click(screen.getByLabelText('Compact'));
  apiMock.electionDefinitionApiClient.updateBallotLayoutSettings
    .expectCallWith({
      electionId,
      paperSize: HmpbBallotPaperSize.Legal,
      compact: true,
    })
    .resolves();
  apiMock.electionDefinitionApiClient.getBallotLayoutSettings
    .expectCallWith({ electionId })
    .resolves({ paperSize: HmpbBallotPaperSize.Legal, compact: true });
  await userEvent.click(screen.getButton('Save'));
  await screen.findButton('Edit');
  expect(screen.getByLabelText('8.5 x 14 inches (Legal)')).toBeChecked();
  expect(screen.getByLabelText('Compact')).toBeChecked();
});

test('Proof Ballots explains why there are no ballot styles to proof yet', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([]);
  apiMock.electionDefinitionApiClient.listBallotStyles
    .expectCallWith({ electionId })
    .resolves([]);
  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([]);
  expectFinalizeBlocker({
    title: 'Ballots Incomplete',
    message:
      'VxAdmin will create ballot styles for your election once you have created districts, precincts, and contests.',
  });
  renderScreen(routerPaths.proofBallotsBallotStyles(electionId));

  await screen.findByText('Ballots Incomplete');
  screen.getByText(
    'VxAdmin will create ballot styles for your election once you have created districts, precincts, and contests.'
  );
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});

test('View Ballot opens a ballot proof to save, print and close back to Ballot Styles', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const precinct: Precinct = {
    id: 'precinct-1',
    name: 'Precinct 1',
    districtIds: ['district-1'],
  };
  const ballotStyle: BallotStyle = {
    id: '1_en',
    groupId: '1',
    precincts: [precinct.id],
    districts: ['district-1'],
    languages: [LanguageCode.ENGLISH],
  };
  expectCurrentInProgressElection(generalElectionInfo);
  expectStateFeatures();
  apiMock.electionDefinitionApiClient.getElectionInfo
    .expectCallWith({ electionId })
    .resolves(generalElectionInfo);
  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([precinct]);
  apiMock.electionDefinitionApiClient.listBallotStyles
    .expectCallWith({ electionId })
    .resolves([ballotStyle]);
  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([]);
  expectFinalizeBlocker();
  expectNoElectionPackage();
  const history = renderScreen(
    routerPaths.proofBallotsBallotStyles(electionId),
    true,
    mockUsbDriveStatus('mounted')
  );
  const table = await screen.findByRole('table');

  apiMock.electionDefinitionApiClient.getBallotLayoutSettings
    .expectCallWith({ electionId })
    .resolves({ paperSize: HmpbBallotPaperSize.Letter, compact: false });
  const preview =
    deferred<
      Awaited<ReturnType<ElectionDefinitionApiClient['getBallotPreviewPdf']>>
    >();
  apiMock.electionDefinitionApiClient.getBallotPreviewPdf
    .expectCallWith({
      electionId,
      ballotStyleId: ballotStyle.id,
      precinctId: precinct.id,
      ballotType: BallotType.Precinct,
      ballotMode: 'official',
      variant: undefined,
    })
    .returns(preview.promise);
  apiMock.setPrinterStatus({ connected: true });
  await userEvent.click(
    within(table).getByRole('button', { name: 'View Ballot' })
  );
  await screen.findByRole('heading', { name: 'View Ballot' });
  expect(screen.getButton('Save PDF')).toBeDisabled();
  expect(screen.getButton('Print')).toBeDisabled();
  preview.resolve(
    ok({
      pdfData: new TextEncoder().encode('mock ballot pdf'),
      fileName: 'PROOF-official-precinct-ballot-Precinct_1-1_en.pdf',
    })
  );
  await waitFor(() => expect(screen.getButton('Save PDF')).toBeEnabled());
  expect(history.location.pathname).toEqual(
    routerPaths.proofBallotsViewBallot(electionId, ballotStyle.id, precinct.id)
  );
  screen.getByText('Precinct 1');
  screen.getByText('8.5 x 11 inches (Letter)');
  expect(
    screen.queryByRole('radio', { name: 'Federal Office Only' })
  ).not.toBeInTheDocument();
  expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  expect(screen.queryButton('Download PDF')).not.toBeInTheDocument();

  const previewInput = {
    electionId,
    ballotStyleId: ballotStyle.id,
    precinctId: precinct.id,
    ballotType: BallotType.Precinct,
    ballotMode: 'official',
    variant: undefined,
  } as const;
  const fileName = 'PROOF-official-precinct-ballot-Precinct_1-1_en.pdf';
  apiMock.electionDefinitionApiClient.saveBallotPreviewPdf
    .expectCallWith({ ...previewInput, filename: fileName })
    .resolves(ok([`/media/usb-drive/${fileName}`]));
  await userEvent.click(await screen.findButton('Save PDF'));
  const saveModal = await screen.findByRole('alertdialog');
  within(saveModal).getByText(fileName);
  await userEvent.click(within(saveModal).getButton('Save'));
  await screen.findByText('Ballot Proof Saved');
  await userEvent.click(within(saveModal).getButton('Close'));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

  apiMock.electionDefinitionApiClient.printBallotPreviewPdf
    .expectCallWith(previewInput)
    .resolves();
  await userEvent.click(screen.getButton('Print'));
  await vi.runOnlyPendingTimersAsync();
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

  expectNoElectionPackage();
  expectStateFeatures();
  expectFinalizeBlocker();
  await userEvent.click(screen.getButton('Close'));
  await screen.findByRole('tab', { name: 'Ballot Styles', selected: true });
  expect(history.location.pathname).toEqual(
    routerPaths.proofBallotsBallotStyles(electionId)
  );
  vi.useRealTimers();
});

test('an election definition in progress is shown on the Election screen', async () => {
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(generalElectionInfo);
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectOptionalRepeatedCallsWith({ electionId })
    .resolves(null);
  const history = renderScreen();

  const card = await screen.findByRole('link', { name: /General Election/ });
  within(card).getByText(/Demo County, DEMO/);
  within(card).getByText('Edit');
  expect(screen.queryButton('Create New Election…')).not.toBeInTheDocument();

  expectElectionInfoQueries(generalElectionInfo);
  await userEvent.click(card);
  await screen.findButton('Edit');
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionInfo(electionId)
  );
});

test('an untitled election definition is shown as Untitled Election', async () => {
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(blankElectionInfo);
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectOptionalRepeatedCallsWith({ electionId })
    .resolves(null);
  renderScreen();

  const card = await screen.findByRole('link', { name: /Untitled Election/ });
  within(card).getByText(/^DEMO/);
});

test('Delete Election discards the election definition', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));

  await userEvent.click(await screen.findButton('Delete Election'));
  let modal = await screen.findByRole('alertdialog');
  await userEvent.click(within(modal).getButton('Cancel'));
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  );

  await userEvent.click(screen.getButton('Delete Election'));
  modal = await screen.findByRole('alertdialog');
  within(modal).getByText(
    'Are you sure you want to delete this election? This action cannot be undone.'
  );
  apiMock.electionDefinitionApiClient.deleteElection
    .expectCallWith({ electionId })
    .resolves();
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(null);
  await userEvent.click(within(modal).getButton('Delete'));

  await screen.findButton('Create New Election…');
  expect(history.location.pathname).toEqual(routerPaths.election);
});

test('the Definition nav item opens Election Info when no Definition tab has been visited', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.electionDefinitionApiClient.getElectionInfo
    .expectCallWith({ electionId })
    .resolves(generalElectionInfo);
  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([]);
  apiMock.electionDefinitionApiClient.listBallotStyles
    .expectCallWith({ electionId })
    .resolves([]);
  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([]);
  expectFinalizeBlocker();
  expectNoElectionPackage();
  apiMock.electionDefinitionApiClient.getStateFeatures
    .expectCallWith({ electionId })
    .resolves({});
  const history = renderScreen(routerPaths.proofBallotsForElection(electionId));
  await screen.findByRole('tab', { name: 'Ballot Styles', selected: true });
  expect(getActiveNavItems()).toEqual(['Proof Ballots']);

  await userEvent.click(
    within(screen.getByRole('navigation')).getButton('Definition')
  );
  await screen.findButton('Edit');
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionInfo(electionId)
  );
  expect(getActiveNavItems()).toEqual(['Definition']);
});

test('the Definition area reopens the last Definition tab visited', async () => {
  const district: District = { id: 'district-1', name: 'District 1' };
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));
  await screen.findButton('Edit');

  apiMock.electionDefinitionApiClient.listDistricts
    .expectCallWith({ electionId })
    .resolves([district]);
  await userEvent.click(screen.getByRole('tab', { name: 'Districts' }));
  await userEvent.click(await screen.findButton('Edit Districts'));
  expect(history.location.pathname).toEqual(
    `${routerPaths.electionDefinitionDistricts(electionId)}/edit`
  );

  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([]);
  apiMock.electionDefinitionApiClient.listBallotStyles
    .expectCallWith({ electionId })
    .resolves([]);
  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([]);
  expectFinalizeBlocker();
  await userEvent.click(
    within(screen.getByRole('navigation')).getButton('Proof Ballots')
  );
  await screen.findByRole('tab', { name: 'Ballot Styles', selected: true });

  await userEvent.click(
    within(screen.getByRole('navigation')).getButton('Definition')
  );
  await screen.findByRole('tab', { name: 'Districts', selected: true });
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionDistricts(electionId)
  );

  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  await userEvent.click(
    within(screen.getByRole('navigation')).getButton('Back')
  );
  await userEvent.click(
    await screen.findByRole('link', { name: /General Election/ })
  );
  await screen.findByRole('tab', { name: 'Districts', selected: true });
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionDistricts(electionId)
  );
});

test('the Definition area redirects to the Election screen without an election definition', async () => {
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(null);
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));

  await screen.findButton('Create New Election…');
  expect(history.location.pathname).toEqual(routerPaths.election);
});

test('unknown Definition paths open Election Info', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  const history = renderScreen(
    `${routerPaths.electionDefinition}/${electionId}`
  );

  await screen.findButton('Edit');
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionInfo(electionId)
  );
});

test('back returns to the Election screen', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));

  await screen.findButton('Edit');
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  await userEvent.click(
    within(screen.getByRole('navigation')).getButton('Back')
  );
  expect(history.location.pathname).toEqual(routerPaths.election);
  await screen.findByRole('link', { name: /General Election/ });
});

test('a definition URL for an old election opens the Election screen', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectOptionalRepeatedCallsWith({ electionId })
    .resolves(null);
  const history = renderScreen(
    routerPaths.electionDefinitionInfo('old-election')
  );

  await screen.findByRole('link', { name: /General Election/ });
  expect(history.location.pathname).toEqual(routerPaths.election);
});

test('the Translations nav item opens the Translations screen for the current election', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo, {
    BALLOT_LANGUAGE_CONFIG: true,
  });
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));
  await screen.findButton('Edit');

  await userEvent.click(
    within(screen.getByRole('navigation')).getButton('Translations')
  );
  await screen.findByRole('heading', { name: 'Translations' });
  expect(history.location.pathname).toEqual(
    routerPaths.translationsForElection(electionId)
  );
  expect(getNavItems()).toEqual([
    'Back',
    'Definition',
    'Translations',
    'Proof Ballots',
    'Finalize',
  ]);
  expect(getActiveNavItems()).toEqual(['Translations']);
});

test('a Translations URL for an old election opens the Election screen', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectOptionalRepeatedCallsWith({ electionId })
    .resolves(null);
  const history = renderScreen(
    routerPaths.translationsForElection('old-election')
  );

  await screen.findByRole('link', { name: /General Election/ });
  expect(history.location.pathname).toEqual(routerPaths.election);
});

test('the Audio nav item opens the Audio screen for the current election', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo, { AUDIO_ENABLED: true });
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));
  await screen.findButton('Edit');

  apiMock.electionDefinitionApiClient.getAudioStrings
    .expectCallWith({ electionId, languageCode: LanguageCode.ENGLISH })
    .resolves([]);
  apiMock.expectGetUsbDriveStatus('no_drive');
  await userEvent.click(
    within(screen.getByRole('navigation')).getButton('Audio')
  );
  await screen.findByRole('heading', { name: 'Audio' });
  expect(history.location.pathname).toEqual(
    routerPaths.audioForElection(electionId)
  );
  expect(getNavItems()).toEqual([
    'Back',
    'Definition',
    'Audio',
    'Proof Ballots',
    'Finalize',
  ]);
  expect(getActiveNavItems()).toEqual(['Audio']);
});

test('an Audio URL for an old election opens the Election screen', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectOptionalRepeatedCallsWith({ electionId })
    .resolves(null);
  const history = renderScreen(routerPaths.audioForElection('old-election'));

  await screen.findByRole('link', { name: /General Election/ });
  expect(history.location.pathname).toEqual(routerPaths.election);
});

test('the Proof Ballots nav item opens ballot proofing for the current election', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  const history = renderScreen(routerPaths.electionDefinitionInfo(electionId));
  await screen.findButton('Edit');

  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([]);
  apiMock.electionDefinitionApiClient.listBallotStyles
    .expectCallWith({ electionId })
    .resolves([]);
  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([]);
  expectFinalizeBlocker();
  expectNoElectionPackage();
  await userEvent.click(
    within(screen.getByRole('navigation')).getButton('Proof Ballots')
  );
  await screen.findByRole('tab', { name: 'Ballot Styles', selected: true });
  expect(history.location.pathname).toEqual(
    routerPaths.proofBallotsBallotStyles(electionId)
  );
  await waitFor(() => apiMock.assertComplete());
});

test.each([
  routerPaths.electionDefinition,
  routerPaths.translations,
  routerPaths.audio,
  routerPaths.proofBallots,
  routerPaths.finalize,
])('%s without an election id opens the Election screen', async (path) => {
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(null);
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  const history = renderScreen(path);

  await screen.findButton('Create New Election…');
  expect(history.location.pathname).toEqual(routerPaths.election);
});

test('a Proof Ballots URL for an old election opens the Election screen', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectOptionalRepeatedCallsWith({ electionId })
    .resolves(null);
  const history = renderScreen(
    routerPaths.proofBallotsForElection('old-election')
  );

  await screen.findByRole('link', { name: /General Election/ });
  expect(history.location.pathname).toEqual(routerPaths.election);
});

test('there is no Definition area when election definition is disabled', async () => {
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  const history = renderScreen(
    routerPaths.electionDefinitionInfo(electionId),
    false
  );

  await screen.findButton('Select Other File...');
  expect(history.location.pathname).toEqual(routerPaths.election);
  expect(screen.queryButton('Create New Election…')).not.toBeInTheDocument();
});

test('election manager has no Definition area when the flag is on', async () => {
  const history = createMemoryHistory({
    initialEntries: [routerPaths.electionDefinition],
  });
  renderInAppContext(<AppRoutes />, {
    apiMock,
    auth: electionManagerAuth,
    history,
  });

  await screen.findByRole('heading', { name: 'Election' });
  await waitFor(() =>
    expect(history.location.pathname).toEqual(routerPaths.election)
  );
});

const finalizePrecinct: Precinct = {
  id: 'precinct-1',
  name: 'Precinct 1',
  districtIds: ['district-1'],
};

const finalizeBallotStyle: BallotStyle = {
  id: '1_en',
  groupId: '1',
  precincts: [finalizePrecinct.id],
  districts: ['district-1'],
  languages: [LanguageCode.ENGLISH],
};

const builtElectionPackage: ElectionPackageRenderingStatus = {
  status: 'succeeded',
  ballotHash: 'ballot-hash',
  officialBallotsPath: 'election-1/official-ballots.zip',
  testBallotsPath: 'election-1/test-ballots.zip',
  ballotFilesAvailable: true,
};

function expectElectionPackage(
  electionPackage: ElectionPackageRenderingStatus | null
) {
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectCallWith({ electionId })
    .resolves(electionPackage);
}

function expectFinalizeQueries({
  electionInfo = generalElectionInfo,
  finalizeBlocker = null,
}: {
  electionInfo?: ElectionInfo;
  finalizeBlocker?: FinalizeBlocker | null;
} = {}) {
  apiMock.electionDefinitionApiClient.getElectionInfo
    .expectCallWith({ electionId })
    .resolves(electionInfo);
  apiMock.electionDefinitionApiClient.getStateFeatures
    .expectCallWith({ electionId })
    .resolves({ EDIT_POLLING_PLACES: true });
  expectFinalizeBlocker(finalizeBlocker);
}

test('Finalize Election renders every ballot with progress, then offers the official and test ballots to save', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionPackage(null);
  expectFinalizeQueries();
  renderScreen(
    routerPaths.finalizeForElection(electionId),
    true,
    mockUsbDriveStatus('mounted')
  );
  await screen.findByText('Election Not Finalized');
  screen.getByRole('heading', { name: 'Finalize' });
  expect(getNavItems()).toEqual([
    'Back',
    'Definition',
    'Proof Ballots',
    'Finalize',
  ]);
  expect(getActiveNavItems()).toEqual(['Finalize']);
  screen.getByText('Proof each ballot style, then finalize the election.');

  await userEvent.click(screen.getButton('Finalize Election'));
  let modal = await screen.findByRole('alertdialog');
  await userEvent.click(within(modal).getButton('Cancel'));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

  await userEvent.click(screen.getButton('Finalize Election'));
  modal = await screen.findByRole('alertdialog');
  within(modal).getByText(/This may take several minutes/);
  apiMock.electionDefinitionApiClient.finalizeElection
    .expectCallWith({ electionId })
    .resolves();
  expectElectionPackage({ status: 'building' });
  await userEvent.click(within(modal).getButton('Finalize Election'));
  await screen.findByText('Finalizing Election');
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  screen.getByText('Preparing to render ballots');

  expectElectionPackage({
    status: 'building',
    progress: { label: 'Rendering test ballots', progress: 1, total: 2 },
  });
  await vi.advanceTimersByTimeAsync(1000);
  await screen.findByText('Rendering test ballots');
  screen.getByRole('progressbar');

  expectElectionPackage(builtElectionPackage);
  await vi.advanceTimersByTimeAsync(1000);
  await screen.findByText('Election Finalized');
  screen.getByText(
    'The election can no longer be edited. Save ballots to a USB drive for printing.'
  );
  screen.getByText(
    'Official precinct and absentee ballots, ready for printing.'
  );
  screen.getByText(
    'Unofficial ballots for use with VotingWorks machines in Test Mode.'
  );

  for (const [title, ballotMode] of [
    ['Official Ballots', 'official'],
    ['Test Ballots', 'test'],
  ] as const) {
    await userEvent.click(screen.getButton(`Save ${title}`));
    const saveModal = await screen.findByRole('alertdialog');
    within(saveModal).getByText(`${ballotMode}-ballots.zip`);
    apiMock.electionDefinitionApiClient.saveElectionPackageBallots
      .expectCallWith({
        electionId,
        ballotMode,
        filename: `${ballotMode}-ballots.zip`,
      })
      .resolves(ok([`/media/usb-drive/${ballotMode}-ballots.zip`]));
    await userEvent.click(within(saveModal).getButton('Save'));
    await screen.findByText(`${title} Saved`);
    await userEvent.click(within(saveModal).getButton('Close'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  }
  vi.useRealTimers();
});

test('a failed build shows its error and the election can be finalized again', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionPackage({ status: 'failed', error: 'Contest is too long' });
  expectFinalizeQueries();
  renderScreen(routerPaths.finalizeForElection(electionId));
  await screen.findByText('Finalizing Failed');
  screen.getByText('Contest is too long');
  await screen.findButton('Finalize Election');
});

test('a build without progress totals shows an empty progress bar', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectStateFeatures();
  expectElectionPackage({
    status: 'building',
    progress: { label: 'Laying out ballots', progress: 0, total: 0 },
  });
  renderScreen(routerPaths.finalizeForElection(electionId));
  await screen.findByText('Laying out ballots');
});

test('a finalized election without test ballots offers only official ballots', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectStateFeatures();
  expectElectionPackage({
    ...builtElectionPackage,
    testBallotsPath: undefined,
  });
  renderScreen(routerPaths.finalizeForElection(electionId));
  await screen.findButton('Save Official Ballots');
  expect(screen.queryButton('Save Test Ballots')).not.toBeInTheDocument();
});

test('a finalized election whose ballot files are missing explains why they cannot be saved', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectStateFeatures();
  expectElectionPackage({
    ...builtElectionPackage,
    ballotFilesAvailable: false,
  });
  renderScreen(routerPaths.finalizeForElection(electionId));
  await screen.findByText('Ballot Files Unavailable');
  expect(screen.queryButton('Save Official Ballots')).not.toBeInTheDocument();
  expect(screen.queryButton('Save Test Ballots')).not.toBeInTheDocument();
});

test.each<{
  description: string;
  queries: Parameters<typeof expectFinalizeQueries>[0];
  title: string;
}>([
  {
    description: 'incomplete election info',
    queries: { electionInfo: blankElectionInfo },
    title: 'Election Incomplete',
  },
  {
    description: 'a finalize blocker',
    queries: {
      finalizeBlocker: {
        title: 'Ballots Incomplete',
        message: 'Create ballot styles first.',
      },
    },
    title: 'Ballots Incomplete',
  },
  {
    description: 'a warning finalize blocker',
    queries: {
      finalizeBlocker: {
        title: 'Election Exceeds System Limits',
        message: 'Too many candidates.',
        severity: 'warning',
      },
    },
    title: 'Election Exceeds System Limits',
  },
])(
  'the election cannot be finalized with $description',
  async ({ queries, title }) => {
    expectCurrentInProgressElection(generalElectionInfo);
    expectElectionPackage(null);
    expectFinalizeQueries(queries);
    renderScreen(routerPaths.finalizeForElection(electionId));
    await screen.findByText(title);
    expect(screen.queryButton('Finalize Election')).not.toBeInTheDocument();
  }
);

test('Proof Ballots shows what blocks finalizing', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  apiMock.electionDefinitionApiClient.listPrecincts
    .expectCallWith({ electionId })
    .resolves([finalizePrecinct]);
  apiMock.electionDefinitionApiClient.listBallotStyles
    .expectCallWith({ electionId })
    .resolves([finalizeBallotStyle]);
  apiMock.electionDefinitionApiClient.listParties
    .expectCallWith({ electionId })
    .resolves([]);
  expectFinalizeBlocker({
    title: 'Election Exceeds System Limits',
    message: 'Too many candidates.',
    severity: 'warning',
  });
  expectNoElectionPackage();
  renderScreen(routerPaths.proofBallotsBallotStyles(electionId));

  await screen.findByText('Election Exceeds System Limits');
  screen.getByText('Too many candidates.');
});

test('a build that finishes while the Election screen is open refreshes the configured election and its system settings', async () => {
  const queryClient = createQueryClient();
  const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectCallWith({ electionId })
    .resolves({ status: 'building' });
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectOptionalRepeatedCallsWith({ electionId })
    .resolves(builtElectionPackage);
  renderInAppContext(<AppRoutes />, {
    apiMock,
    auth: systemAdministratorAuth,
    history: createMemoryHistory({ initialEntries: [routerPaths.election] }),
    electionDefinition: null,
    isElectionDefinitionEnabled: true,
    queryClient,
  });
  await screen.findByRole('link', { name: /General Election/ });

  await waitFor(
    () =>
      expect(invalidateQueries).toHaveBeenCalledWith(
        getSystemSettings.queryKey()
      ),
    { timeout: 3000 }
  );
  expect(invalidateQueries).toHaveBeenCalledWith(
    getCurrentElectionMetadata.queryKey()
  );
});

test('losing access while a build is rendering does not crash VxAdmin', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectCallWith({ electionId })
    .resolves({ status: 'building' });
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectCallWith({ electionId })
    .throws(new grout.UserError('auth:forbidden'));
  renderScreen();
  await screen.findByRole('link', { name: /General Election/ });

  await waitFor(() => apiMock.assertComplete(), { timeout: 3000 });
  expect(screen.queryByText('Test Error Boundary')).not.toBeInTheDocument();
  screen.getByRole('link', { name: /General Election/ });
});

test('a rendering status error other than losing access still reaches the error boundary', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectCallWith({ electionId })
    .throws(new Error('unexpected'));
  await suppressingConsoleOutput(async () => {
    renderScreen();
    await screen.findByText('Test Error Boundary');
  });
});

test('a Finalize URL for an old election opens the Election screen', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getElectionPackageRenderingStatus
    .expectOptionalRepeatedCallsWith({ electionId })
    .resolves(null);
  const history = renderScreen(routerPaths.finalizeForElection('old-election'));
  await screen.findByRole('link', { name: /General Election/ });
  expect(history.location.pathname).toEqual(routerPaths.election);
});

test('a finalized election definition cannot be edited', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo, {}, builtElectionPackage);
  renderScreen(routerPaths.electionDefinitionInfo(electionId));
  expect(await screen.findButton('Edit')).toBeDisabled();
  expect(screen.getButton('Delete Election')).toBeDisabled();
});

test('a failed build leaves the election definition editable', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(
    generalElectionInfo,
    {},
    { status: 'failed', error: 'Contest is too long' }
  );
  renderScreen(routerPaths.electionDefinitionInfo(electionId));
  expect(await screen.findButton('Edit')).toBeEnabled();
  expect(screen.getButton('Delete Election')).toBeEnabled();
});

test('an election definition cannot be edited or deleted while its election package is rendering', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo, {}, { status: 'building' });
  renderScreen(routerPaths.electionDefinitionInfo(electionId));
  expect(await screen.findButton('Edit')).toBeDisabled();
  expect(screen.getButton('Delete Election')).toBeDisabled();
});

test('the ballot layout is locked once the election is finalized', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionPackage(builtElectionPackage);
  apiMock.electionDefinitionApiClient.getStateFeatures
    .expectCallWith({ electionId })
    .resolves({});
  apiMock.electionDefinitionApiClient.getBallotLayoutSettings
    .expectCallWith({ electionId })
    .resolves({ paperSize: HmpbBallotPaperSize.Letter, compact: false });
  renderScreen(routerPaths.proofBallotsBallotLayout(electionId));
  expect(await screen.findButton('Edit')).toBeDisabled();
});

test('Create Election From Existing… creates an election from a file and opens Election Info', async () => {
  const kiosk = mockKiosk(vi.fn);
  window.kiosk = kiosk;
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([]);
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(null);
  const history = renderScreen(
    routerPaths.election,
    true,
    mockUsbDriveStatus('mounted')
  );

  kiosk.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
  await userEvent.click(
    await screen.findButton('Create Election From Existing…')
  );
  expect(kiosk.showOpenDialog).toHaveBeenLastCalledWith({
    properties: ['openFile'],
    defaultPath: '/test-mount-point',
    filters: [{ name: '', extensions: ['zip', 'json'] }],
  });

  const errors: Array<[ElectionImportError, string]> = [
    [{ type: 'file-not-on-usb-drive' }, 'The file must be on the USB drive.'],
    [
      { type: 'invalid-package', error: { type: 'invalid-zip' } },
      'Invalid election package zip file.',
    ],
    [{ type: 'invalid-election-file' }, 'Invalid election definition file.'],
    [
      {
        type: 'unsupported-election',
        message: 'Combined ballot primaries are not supported in this state.',
      },
      'Combined ballot primaries are not supported in this state.',
    ],
    [
      {
        type: 'invalid-election',
        message: 'The election has more than one district named "District 1".',
      },
      'The election has more than one district named "District 1".',
    ],
  ];
  for (const [error, message] of errors) {
    kiosk.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ['/media/usb-drive/election.json'],
    });
    apiMock.electionDefinitionApiClient.createInProgressElectionFromFile
      .expectCallWith({ filePath: '/media/usb-drive/election.json' })
      .resolves(err(error));
    apiMock.electionDefinitionApiClient.getCurrentInProgressElection
      .expectCallWith()
      .resolves(null);
    await userEvent.click(screen.getButton('Create Election From Existing…'));
    const modal = await screen.findByRole('alertdialog');
    within(modal).getByText('Unable to Create Election');
    within(modal).getByText(message);
    await userEvent.click(within(modal).getButton('Close'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  }

  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: ['/media/usb-drive/election-package.zip'],
  });
  apiMock.electionDefinitionApiClient.createInProgressElectionFromFile
    .expectCallWith({ filePath: '/media/usb-drive/election-package.zip' })
    .resolves(ok(electionId));
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(generalElectionInfo);
  expectElectionInfoQueries(generalElectionInfo);
  await userEvent.click(screen.getButton('Create Election From Existing…'));
  await screen.findByRole('tab', { name: 'Election Info', selected: true });
  expect(history.location.pathname).toEqual(
    routerPaths.electionDefinitionInfo(electionId)
  );
});

test('Create Election From Existing… is only offered when a USB drive is inserted', async () => {
  apiMock.apiClient.listPotentialElectionPackagesOnUsbDrive
    .expectCallWith()
    .resolves(err({ type: 'no-entity', message: 'No USB drive found' }));
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(null);
  renderScreen(routerPaths.election, true, mockUsbDriveStatus('no_drive'));
  await screen.findButton('Create New Election…');
  expect(
    screen.queryByRole('button', { name: 'Create Election From Existing…' })
  ).not.toBeInTheDocument();
});

test('other election actions are disabled while an election is being created from an existing one', async () => {
  const kiosk = mockKiosk(vi.fn);
  window.kiosk = kiosk;
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([
    {
      name: 'election-package.zip',
      path: '/media/usb-drive/election-package.zip',
      ctime: new Date('2026-11-01T00:00:00.000'),
    },
  ]);
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(null);
  renderScreen(routerPaths.election, true, mockUsbDriveStatus('mounted'));
  await screen.findButton('Create Election From Existing…');

  kiosk.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: ['/media/usb-drive/election.json'],
  });
  const clone =
    deferred<
      Awaited<
        ReturnType<
          ElectionDefinitionApiClient['createInProgressElectionFromFile']
        >
      >
    >();
  apiMock.electionDefinitionApiClient.createInProgressElectionFromFile
    .expectCallWith({ filePath: '/media/usb-drive/election.json' })
    .returns(clone.promise);
  await userEvent.click(screen.getButton('Create Election From Existing…'));
  await waitFor(() =>
    expect(screen.getButton('Create New Election…')).toBeDisabled()
  );
  expect(screen.getButton('Select Other File...')).toBeDisabled();
  expect(
    screen.getByText('election-package.zip').closest('tr')
  ).toHaveAttribute('aria-disabled', 'true');

  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(null);
  clone.resolve(err({ type: 'invalid-election-file' }));
  const modal = await screen.findByRole('alertdialog');
  await userEvent.click(within(modal).getButton('Close'));
  expect(screen.getButton('Create New Election…')).toBeEnabled();
});

test('Create Election From Existing… is offered next to Create New Election… when the USB drive has election packages', async () => {
  apiMock.expectListPotentialElectionPackagesOnUsbDrive([
    {
      name: 'election-package.zip',
      path: '/media/usb-drive/election-package.zip',
      ctime: new Date('2026-11-01T00:00:00.000'),
    },
  ]);
  apiMock.electionDefinitionApiClient.getCurrentInProgressElection
    .expectCallWith()
    .resolves(null);
  renderScreen(routerPaths.election, true, mockUsbDriveStatus('mounted'));
  await screen.findButton('Create New Election…');
  screen.getButton('Create Election From Existing…');
});

test('an election loaded from a USB drive shows only its read-only definition', async () => {
  expectCurrentInProgressElection(generalElectionInfo);
  expectElectionInfoQueries(
    generalElectionInfo,
    { BALLOT_LANGUAGE_CONFIG: true, AUDIO_ENABLED: true },
    { status: 'loaded' }
  );
  renderScreen(routerPaths.electionDefinitionInfo(electionId));
  expect(await screen.findButton('Edit')).toBeDisabled();
  expect(getNavItems()).toEqual(['Back', 'Definition']);
});

test.each([
  routerPaths.translationsForElection(electionId),
  routerPaths.audioForElection(electionId),
  routerPaths.proofBallotsBallotStyles(electionId),
  routerPaths.finalizeForElection(electionId),
])(
  '%s opens the definition for an election loaded from a USB drive',
  async (path) => {
    expectCurrentInProgressElection(generalElectionInfo);
    expectElectionInfoQueries(generalElectionInfo, {}, { status: 'loaded' });
    const history = renderScreen(path);
    await screen.findButton('Edit');
    expect(history.location.pathname).toEqual(
      routerPaths.electionDefinitionInfo(electionId)
    );
  }
);
