import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import {
  electionCombinedBallotPrimaryFixtures,
  electionFamousNames2021Fixtures,
  electionTwoPartyPrimaryFixtures,
} from '@votingworks/fixtures';
import { HP_4001_PRINTER_CONFIG } from '@votingworks/printing';
import {
  BallotType,
  DEFAULT_SYSTEM_SETTINGS,
  hasSplits,
  LanguageCode,
  type BallotStyle,
  type Election,
  type PrecinctWithSplits,
  type PrinterStatus,
} from '@votingworks/types';
import { assert, err, find, ok } from '@votingworks/basics';
import { userEvent } from '@testing-library/user-event';
import {
  render,
  screen,
  waitFor,
  within,
} from '../../test/react_testing_library.tsx';
import { PRINT_HANDOFF_MODAL_LINGER_SECONDS } from '../constants.ts';
import {
  type ApiMock,
  ApiMockProvider,
  createApiMock,
} from '../../test/mock_api_client.tsx';
import { PrintScreen } from './print_screen.tsx';

const electionDefinition =
  electionFamousNames2021Fixtures.readElectionDefinition();

// This polling place covers only the North Lincoln precinct (id '23').
const SINGLE_PRECINCT_POLLING_PLACE_ID = '23-polling-place';

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
  vi.useRealTimers();
});

function mockBaseQueries({
  pollingPlaceId = null,
  printer = { connected: true, config: HP_4001_PRINTER_CONFIG },
}: { pollingPlaceId?: string | null; printer?: PrinterStatus } = {}) {
  apiMock.getDeviceStatuses.expectRepeatedCallsWith().resolves({
    usbDrive: { status: 'no_drive' },
    printer,
  });
  apiMock.getElectionRecord.expectCallWith().resolves({
    electionDefinition,
    electionPackageHash: 'test-hash',
  });
  apiMock.getMachineConfig.expectCallWith().resolves({
    machineId: 'test-machine',
    codeVersion: 'test-version',
  });
  apiMock.getPollingPlaceId.expectCallWith().resolves(pollingPlaceId);
  apiMock.getSystemSettings.expectCallWith().resolves(DEFAULT_SYSTEM_SETTINGS);
  apiMock.getTestMode.expectCallWith().resolves(true);
}

function renderScreen({
  isElectionManagerAuth,
}: {
  isElectionManagerAuth: boolean;
}) {
  return render(
    <ApiMockProvider apiMock={apiMock}>
      <MemoryRouter initialEntries={['/print']}>
        <PrintScreen isElectionManagerAuth={isElectionManagerAuth} />
      </MemoryRouter>
    </ApiMockProvider>
  );
}

test('poll workers only see precincts for the configured polling place', async () => {
  mockBaseQueries({ pollingPlaceId: SINGLE_PRECINCT_POLLING_PLACE_ID });
  renderScreen({ isElectionManagerAuth: false });

  await screen.findByRole('option', { name: 'North Lincoln' });
  expect(
    screen.queryByRole('option', { name: 'South Lincoln' })
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('option', { name: 'East Lincoln' })
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('option', { name: 'West Lincoln' })
  ).not.toBeInTheDocument();
});

test('election managers see all precincts regardless of the configured polling place', async () => {
  mockBaseQueries({ pollingPlaceId: SINGLE_PRECINCT_POLLING_PLACE_ID });
  renderScreen({ isElectionManagerAuth: true });

  await screen.findByRole('option', { name: 'North Lincoln' });
  screen.getByRole('option', { name: 'South Lincoln' });
  screen.getByRole('option', { name: 'East Lincoln' });
  screen.getByRole('option', { name: 'West Lincoln' });
});

test('disables printing and labels the printer status when the printer is blocked', async () => {
  mockBaseQueries({
    printer: {
      connected: true,
      config: HP_4001_PRINTER_CONFIG,
      richStatus: {
        state: 'stopped',
        stateReasons: ['cover-open-error'],
        markerInfos: [],
      },
    },
  });
  renderScreen({ isElectionManagerAuth: true });

  await userEvent.click(
    await screen.findByRole('option', { name: 'North Lincoln' })
  );
  await screen.findByText('Cover Open');
  expect(screen.getByRole('button', { name: /Print Ballot/ })).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'Print All Ballot Styles' })
  ).toBeDisabled();
});

test('disables printing when copies is zero', async () => {
  mockBaseQueries({ pollingPlaceId: SINGLE_PRECINCT_POLLING_PLACE_ID });
  renderScreen({ isElectionManagerAuth: false });

  await userEvent.click(
    await screen.findByRole('option', { name: 'North Lincoln' })
  );
  const printButton = screen.getByRole('button', { name: /Print Ballot/ });
  expect(printButton).toBeEnabled();

  const copiesInput = screen.getByDisplayValue('1');
  await userEvent.clear(copiesInput);
  expect(copiesInput).toHaveValue('');
  expect(printButton).toBeDisabled();

  await userEvent.type(copiesInput, '0');
  expect(copiesInput).toHaveValue('0');
  expect(printButton).toBeDisabled();

  await userEvent.clear(copiesInput);
  await userEvent.type(copiesInput, '2');
  expect(printButton).toBeEnabled();
});

const PRINT_JOB_ID = 1;

function expectPrintBallot(
  partial: {
    precinctId?: string;
    splitId?: string;
    partyId?: string;
    languageCode?: LanguageCode;
    ballotType?: BallotType;
    copies?: number;
  } = {}
) {
  apiMock.printBallot
    .expectCallWith({
      precinctId: '23',
      splitId: '',
      partyId: undefined,
      languageCode: LanguageCode.ENGLISH,
      ballotType: BallotType.Precinct,
      copies: 1,
      ...partial,
    })
    .resolves(PRINT_JOB_ID);
}

async function selectPrecinctAndPrint() {
  await userEvent.click(
    await screen.findByRole('option', { name: 'North Lincoln' })
  );
  await userEvent.click(screen.getByRole('button', { name: /Print Ballot/ }));
}

test('shows a dismissable modal when the print job fails', async () => {
  mockBaseQueries({ pollingPlaceId: SINGLE_PRECINCT_POLLING_PLACE_ID });
  expectPrintBallot();
  apiMock.getPrintJobStatus
    .expectRepeatedCallsWith({ jobId: PRINT_JOB_ID })
    .resolves(ok({ outcome: 'failed', reason: 'Printer is out of paper.' }));
  renderScreen({ isElectionManagerAuth: false });

  await selectPrecinctAndPrint();

  await screen.findByRole('heading', { name: 'Ballot Not Printed' });
  expect(screen.queryByText('Printing')).not.toBeInTheDocument();
  screen.getByText('Printer is out of paper.');
  await userEvent.click(screen.getByRole('button', { name: 'Close' }));

  await vi.waitFor(() => {
    expect(
      screen.queryByRole('heading', { name: 'Ballot Not Printed' })
    ).not.toBeInTheDocument();
  });
});

test('keeps the printing modal up briefly after handoff, then closes it', async () => {
  mockBaseQueries({ pollingPlaceId: SINGLE_PRECINCT_POLLING_PLACE_ID });
  expectPrintBallot();
  apiMock.getPrintJobStatus
    .expectRepeatedCallsWith({ jobId: PRINT_JOB_ID })
    .resolves(ok({ outcome: 'sent-to-printer' }));
  renderScreen({ isElectionManagerAuth: false });

  await selectPrecinctAndPrint();

  await screen.findByText('Printing');
  await vi.advanceTimersByTimeAsync(
    PRINT_HANDOFF_MODAL_LINGER_SECONDS * 1000 - 100
  );
  screen.getByText('Printing');

  await vi.advanceTimersByTimeAsync(100);
  await vi.waitFor(() => {
    expect(screen.queryByText('Printing')).not.toBeInTheDocument();
  });
  expect(
    screen.queryByRole('heading', { name: 'Ballot Not Printed' })
  ).not.toBeInTheDocument();
});

test('keeps the printing modal up while the job is in progress', async () => {
  mockBaseQueries({ pollingPlaceId: SINGLE_PRECINCT_POLLING_PLACE_ID });
  expectPrintBallot();
  apiMock.getPrintJobStatus
    .expectRepeatedCallsWith({ jobId: PRINT_JOB_ID })
    .resolves(ok({ outcome: 'in-progress' }));
  renderScreen({ isElectionManagerAuth: false });

  await selectPrecinctAndPrint();

  await screen.findByText('Printing');
  await vi.advanceTimersByTimeAsync(5000);
  screen.getByText('Printing');
});

test('treats an unknown print job as a failure', async () => {
  mockBaseQueries({ pollingPlaceId: SINGLE_PRECINCT_POLLING_PLACE_ID });
  expectPrintBallot();
  apiMock.getPrintJobStatus
    .expectRepeatedCallsWith({ jobId: PRINT_JOB_ID })
    .resolves(err(new Error('no status tracked for print job 1')));
  renderScreen({ isElectionManagerAuth: false });

  await selectPrecinctAndPrint();

  await screen.findByRole('heading', { name: 'Ballot Not Printed' });
  expect(
    screen.queryByText('no status tracked for print job 1')
  ).not.toBeInTheDocument();
});

describe('closed primary election', () => {
  function renderWithClosedPrimary(opts: { withNonPartisanBallot: boolean }) {
    const baseElection = electionTwoPartyPrimaryFixtures.readElection();

    const partisanBallotStyle = baseElection.ballotStyles[0]!;
    assert(!!partisanBallotStyle.partyId);

    const wholePrecinct = baseElection.precincts[0]!;
    assert(!hasSplits(wholePrecinct));

    const splitPrecinct: PrecinctWithSplits = {
      id: 'splitPrecinct',
      name: 'Split Precinct',
      splits: [
        {
          districtIds: partisanBallotStyle.districts,
          id: 'split1',
          name: 'Split 1',
        },
        { districtIds: [], id: 'split2', name: 'Split 2' },
      ],
    };

    const nonPartisanBallotStyle: BallotStyle = {
      ...partisanBallotStyle,
      groupId: '1-NP',
      id: '1-NP_en',
      partyId: undefined,
      precincts: [wholePrecinct.id, splitPrecinct.id],
    };

    const election: Election = {
      ...baseElection,
      ballotStyles: opts.withNonPartisanBallot
        ? [...baseElection.ballotStyles, nonPartisanBallotStyle]
        : baseElection.ballotStyles,
      precincts: [...baseElection.precincts, splitPrecinct],
      primaryType: 'closed',
    };

    const pollingPlace = find(
      election.pollingPlaces,
      (p) => wholePrecinct.id in p.precincts
    );

    const party = find(
      election.parties,
      (p) => p.id === partisanBallotStyle.partyId
    );

    mockBaseQueries({ pollingPlaceId: pollingPlace.id });
    apiMock.getElectionRecord.reset();
    apiMock.getElectionRecord.expectCallWith().resolves({
      electionDefinition: { ballotHash: 'irrelevant', election },
      electionPackageHash: 'test-hash',
    });

    renderScreen({ isElectionManagerAuth: true });

    return {
      election,
      partisanBallotStyle,
      nonPartisanBallotStyle,
      party,
      splitPrecinct,
      wholePrecinct,
    };
  }

  test('omits nonpartisan party option if none present in election', async () => {
    const ctx = renderWithClosedPrimary({ withNonPartisanBallot: false });

    const precinctOption = await screen.findByRole('option', {
      name: ctx.wholePrecinct.name,
    });
    await userEvent.click(precinctOption);
    screen.getByRole('radio', { name: ctx.party.name });

    expect(
      screen.queryByRole('radio', { name: 'Nonpartisan' })
    ).not.toBeInTheDocument();
  });

  test('sends print request with undefined party ID for nonpartisan primary ballot', async () => {
    const ctx = renderWithClosedPrimary({ withNonPartisanBallot: true });

    const precinctOption = await screen.findByRole('option', {
      name: ctx.splitPrecinct.name,
    });

    await userEvent.click(precinctOption);

    // Nonpartisan option shouldn't be available until an eligible split is
    // selected.
    expect(
      screen.queryByRole('radio', { name: 'Nonpartisan' })
    ).not.toBeInTheDocument();

    const split = ctx.splitPrecinct.splits[0]!;
    await userEvent.click(screen.getByRole('option', { name: split.name }));
    await userEvent.click(screen.getByRole('radio', { name: 'Nonpartisan' }));

    expectPrintBallot({
      partyId: undefined,
      precinctId: ctx.splitPrecinct.id,
      splitId: split.id,
    });

    apiMock.getPrintJobStatus
      .expectRepeatedCallsWith({ jobId: PRINT_JOB_ID })
      .resolves(ok({ outcome: 'sent-to-printer' }));

    await userEvent.click(screen.getButton('Print Ballot'));
    await waitFor(() => apiMock.assertComplete());
  });

  test('sends print request with party ID for partisan primary ballot', async () => {
    const ctx = renderWithClosedPrimary({ withNonPartisanBallot: true });

    const precinctOption = await screen.findByRole('option', {
      name: ctx.wholePrecinct.name,
    });
    await userEvent.click(precinctOption);
    await userEvent.click(screen.getByRole('radio', { name: ctx.party.name }));

    expectPrintBallot({
      partyId: ctx.party.id,
      precinctId: ctx.wholePrecinct.id,
    });

    apiMock.getPrintJobStatus
      .expectRepeatedCallsWith({ jobId: PRINT_JOB_ID })
      .resolves(ok({ outcome: 'sent-to-printer' }));

    await userEvent.click(screen.getButton('Print Ballot'));
    await waitFor(() => apiMock.assertComplete());
  });

  test('clears party selection when switching to precinct with no matching ballot style', async () => {
    const ctx = renderWithClosedPrimary({ withNonPartisanBallot: true });

    const precinctOption = await screen.findByRole('option', {
      name: ctx.wholePrecinct.name,
    });
    await userEvent.click(precinctOption);
    await userEvent.click(screen.getByRole('radio', { name: 'Nonpartisan' }));

    const otherPrecinct = find(
      ctx.election.precincts,
      (p) =>
        p.id !== ctx.wholePrecinct.id &&
        !ctx.nonPartisanBallotStyle.precincts.includes(p.id)
    );
    const otherPrecinctOption = screen.getByRole('option', {
      name: otherPrecinct.name,
    });

    expect(screen.getButton('Print Ballot')).toBeEnabled();
    await userEvent.click(otherPrecinctOption);
    await waitFor(() =>
      expect(screen.getButton('Print Ballot')).toBeDisabled()
    );
  });
});

describe('combined primary election', () => {
  function renderWithCombinedPrimary() {
    const election = electionCombinedBallotPrimaryFixtures.readElection();
    const ballotStyle = election.ballotStyles[0]!;

    const precinct = find(
      election.precincts,
      (p) => p.id === ballotStyle.precincts[0]!
    );

    const pollingPlace = find(
      election.pollingPlaces,
      (p) => precinct.id in p.precincts
    );

    mockBaseQueries({ pollingPlaceId: pollingPlace.id });
    apiMock.getElectionRecord.reset();
    apiMock.getElectionRecord.expectCallWith().resolves({
      electionDefinition: { ballotHash: 'irrelevant', election },
      electionPackageHash: 'test-hash',
    });

    renderScreen({ isElectionManagerAuth: true });

    return { election, ballotStyle, precinct };
  }

  test('omits party options', async () => {
    const ctx = renderWithCombinedPrimary();
    await screen.findByRole('option', { name: ctx.precinct.name });

    for (const p of ctx.election.parties) {
      expect(
        screen.queryByRole('radio', { name: p.name })
      ).not.toBeInTheDocument();
    }

    expect(
      screen.queryByRole('radio', { name: 'Nonpartisan' })
    ).not.toBeInTheDocument();
  });
});

function mockChangingDeviceStatuses() {
  apiMock.getDeviceStatuses.reset();
  let batteryLevel = 0.9;
  function getDeviceStatuses() {
    batteryLevel -= 0.0001;
    return Promise.resolve({
      usbDrive: { status: 'no_drive' },
      printer: { connected: true, config: HP_4001_PRINTER_CONFIG },
      battery: { level: batteryLevel, discharging: true },
    });
  }
  Object.assign(apiMock, { getDeviceStatuses });
}

test('print all ballot styles closes its modal while device statuses keep changing', async () => {
  mockBaseQueries({ pollingPlaceId: SINGLE_PRECINCT_POLLING_PLACE_ID });
  mockChangingDeviceStatuses();
  apiMock.getDistinctBallotStylesCount
    .expectRepeatedCallsWith({
      ballotType: BallotType.Precinct,
      languageCode: LanguageCode.ENGLISH,
    })
    .resolves(2);
  apiMock.printAllBallotStyles
    .expectCallWith({
      ballotType: BallotType.Precinct,
      copiesPerStyle: 1,
      languageCode: LanguageCode.ENGLISH,
    })
    .resolves(ok(PRINT_JOB_ID));
  apiMock.getPrintJobStatus
    .expectRepeatedCallsWith({ jobId: PRINT_JOB_ID })
    .resolves(ok({ outcome: 'sent-to-printer' }));
  renderScreen({ isElectionManagerAuth: true });

  await userEvent.click(
    await screen.findByRole('button', { name: 'Print All Ballot Styles' })
  );
  await userEvent.click(
    await screen.findByRole('button', { name: /Print 2 Ballot Styles/ })
  );

  await screen.findByText('Printing');
  await vi.advanceTimersByTimeAsync(
    PRINT_HANDOFF_MODAL_LINGER_SECONDS * 1000 + 500
  );
  expect(screen.queryByText('Printing')).not.toBeInTheDocument();
});

test('disables the open print all confirm action when the printer becomes blocked', async () => {
  mockBaseQueries();
  apiMock.getDistinctBallotStylesCount
    .expectRepeatedCallsWith({
      ballotType: BallotType.Precinct,
      languageCode: LanguageCode.ENGLISH,
    })
    .resolves(2);
  renderScreen({ isElectionManagerAuth: true });

  await userEvent.click(
    await screen.findByRole('button', { name: 'Print All Ballot Styles' })
  );
  const confirmButton = await screen.findByRole('button', {
    name: /Print 2 Ballot Styles/,
  });
  expect(confirmButton).toBeEnabled();

  apiMock.getDeviceStatuses.reset();
  apiMock.getDeviceStatuses.expectRepeatedCallsWith().resolves({
    usbDrive: { status: 'no_drive' },
    printer: {
      connected: true,
      config: HP_4001_PRINTER_CONFIG,
      richStatus: {
        state: 'idle',
        stateReasons: ['media-empty-report'],
        markerInfos: [],
      },
    },
  });
  await vi.waitFor(() => {
    expect(
      screen.getByRole('button', { name: /Print 2 Ballot Styles/ })
    ).toBeDisabled();
  });
});

test('disables the print all confirm action when copies is zero', async () => {
  mockBaseQueries();
  apiMock.getDistinctBallotStylesCount
    .expectRepeatedCallsWith({
      ballotType: BallotType.Precinct,
      languageCode: LanguageCode.ENGLISH,
    })
    .resolves(2);
  renderScreen({ isElectionManagerAuth: true });

  await userEvent.click(
    await screen.findByRole('button', { name: 'Print All Ballot Styles' })
  );
  const confirmButton = await screen.findByRole('button', {
    name: /Print 2 Ballot Styles/,
  });
  expect(confirmButton).toBeEnabled();

  const copiesInput = within(screen.getByRole('alertdialog')).getByDisplayValue(
    '1'
  );
  await userEvent.clear(copiesInput);
  expect(confirmButton).toBeDisabled();

  await userEvent.type(copiesInput, '0');
  expect(confirmButton).toBeDisabled();

  await userEvent.clear(copiesInput);
  await userEvent.type(copiesInput, '3');
  expect(confirmButton).toBeEnabled();
});
