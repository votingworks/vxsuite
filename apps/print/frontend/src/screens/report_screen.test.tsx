import { find } from '@votingworks/basics';
import { electionTwoPartyPrimaryFixtures } from '@votingworks/fixtures';
import { HP_4001_PRINTER_CONFIG } from '@votingworks/printing';
import {
  DEFAULT_SYSTEM_SETTINGS,
  LanguageCode,
  type BallotStyle,
  type Election,
} from '@votingworks/types';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, test, vi } from 'vitest';
import {
  type ApiMock,
  ApiMockProvider,
  createApiMock,
} from '../../test/mock_api_client.tsx';
import { render, screen, within } from '../../test/react_testing_library.tsx';
import { ReportScreen } from './report_screen.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
  vi.useRealTimers();
});

test('shows appropriate party label for partisan and nonpartisan primary ballots', async () => {
  const baseElection = electionTwoPartyPrimaryFixtures.readElection();

  const partisanBallotStyle = baseElection.ballotStyles[0]!;
  const nonPartisanBallotStyle: BallotStyle = {
    ...partisanBallotStyle,
    groupId: '1-NP',
    id: '1-NP_en',
    partyId: undefined,
  };

  const election: Election = {
    ...baseElection,
    ballotStyles: [...baseElection.ballotStyles, nonPartisanBallotStyle],
    primaryType: 'closed',
  };

  const precinct = find(
    election.precincts,
    (p) => p.id === nonPartisanBallotStyle.precincts[0]!
  );

  const pollingPlace = find(
    election.pollingPlaces,
    (p) => precinct.id in p.precincts
  );

  const party = find(
    election.parties,
    (p) => p.id === partisanBallotStyle.partyId
  );

  apiMock.getDeviceStatuses.expectRepeatedCallsWith().resolves({
    usbDrive: { status: 'no_drive' },
    printer: { connected: true, config: HP_4001_PRINTER_CONFIG },
  });
  apiMock.getElectionRecord.expectCallWith().resolves({
    electionDefinition: { ballotHash: 'irrelevant', election },
    electionPackageHash: 'test-hash',
  });
  apiMock.getMachineConfig.expectCallWith().resolves({
    machineId: 'test-machine',
    codeVersion: 'test-version',
  });
  apiMock.getPollingPlaceId.expectCallWith().resolves(pollingPlace.id);
  apiMock.getSystemSettings.expectCallWith().resolves(DEFAULT_SYSTEM_SETTINGS);
  apiMock.getTestMode.expectCallWith().resolves(true);
  apiMock.getBallotPrintCounts.expectRepeatedCallsWith().resolves([
    {
      ballotStyleId: partisanBallotStyle.id,
      precinctId: precinct.id,
      precinctOrSplitName: precinct.name,
      partyName: party.name,
      languageCode: LanguageCode.ENGLISH,
      absenteeCount: 1,
      precinctCount: 2,
      totalCount: 3,
    },
    {
      ballotStyleId: nonPartisanBallotStyle.id,
      precinctId: precinct.id,
      precinctOrSplitName: precinct.name,
      partyName: 'Nonpartisan',
      languageCode: LanguageCode.ENGLISH,
      absenteeCount: 4,
      precinctCount: 5,
      totalCount: 9,
    },
  ]);

  render(
    <ApiMockProvider apiMock={apiMock}>
      <MemoryRouter initialEntries={['/report']}>
        <ReportScreen isElectionManagerAuth />
      </MemoryRouter>
    </ApiMockProvider>
  );

  await screen.findByRole('columnheader', { name: 'Party' });

  const partisanCell = screen.getByRole('cell', { name: party.name });
  const partisanRow = partisanCell.closest('tr')!;
  within(partisanRow).getByRole('cell', { name: precinct.name });
  within(partisanRow).getByRole('cell', { name: '3' });

  const nonPartisanCell = screen.getByRole('cell', { name: 'Nonpartisan' });
  const nonPartisanRow = nonPartisanCell.closest('tr')!;
  within(nonPartisanRow).getByRole('cell', { name: precinct.name });
  within(nonPartisanRow).getByRole('cell', { name: '9' });
});
