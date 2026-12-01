import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  electionPrimaryPrecinctSplitsFixtures,
  readElectionTwoPartyPrimaryDefinition,
} from '@votingworks/fixtures';
import { hasTextAcrossElements } from '@votingworks/test-utils';
import {
  DEFAULT_SYSTEM_SETTINGS,
  type ElectionDefinition,
  type SystemSettings,
} from '@votingworks/types';
import {
  isVoterTurnoutReportEnabled,
  ReportsScreen,
} from './reports_screen.tsx';
import { renderInAppContext } from '../../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../../test/helpers/mock_api_client.ts';
import { screen } from '../../../test/react_testing_library.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date('2020-11-03T22:22:00'),
  });

  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
});

const electionDefinition = readElectionTwoPartyPrimaryDefinition();

describe('isVoterTurnoutReportEnabled', () => {
  const { election } = readElectionTwoPartyPrimaryDefinition();
  const { election: splitElection } =
    electionPrimaryPrecinctSplitsFixtures.readElectionDefinition();

  test('returns false when counts are null', () => {
    expect(isVoterTurnoutReportEnabled(election, null)).toEqual(false);
  });

  test('returns false when counts are undefined', () => {
    expect(isVoterTurnoutReportEnabled(election, undefined)).toEqual(false);
  });

  test('returns false when a precinct is missing counts', () => {
    expect(
      isVoterTurnoutReportEnabled(election, { 'precinct-1': { total: 100 } })
    ).toEqual(false);
  });

  test('returns true when all non-split precincts have counts', () => {
    expect(
      isVoterTurnoutReportEnabled(election, {
        'precinct-1': { total: 100 },
        'precinct-2': { total: 200 },
      })
    ).toEqual(true);
  });

  test('returns false when a split precinct has a number instead of splits object', () => {
    expect(
      isVoterTurnoutReportEnabled(splitElection, {
        'precinct-c1-w1-1': { total: 100 },
        'precinct-c1-w1-2': { total: 200 },
        'precinct-c1-w2': { total: 300 },
        'precinct-c2': { total: 400 },
      })
    ).toEqual(false);
  });

  test('returns false when a split precinct is missing some splits', () => {
    expect(
      isVoterTurnoutReportEnabled(splitElection, {
        'precinct-c1-w1-1': { total: 100 },
        'precinct-c1-w1-2': { total: 200 },
        'precinct-c1-w2': { total: 300 },
        'precinct-c2': { splits: { 'precinct-c2-split-1': { total: 150 } } },
      })
    ).toEqual(false);
  });

  test('returns true when all precincts and splits have counts', () => {
    expect(
      isVoterTurnoutReportEnabled(splitElection, {
        'precinct-c1-w1-1': { total: 100 },
        'precinct-c1-w1-2': { total: 200 },
        'precinct-c1-w2': { total: 300 },
        'precinct-c2': {
          splits: {
            'precinct-c2-split-1': { total: 150 },
            'precinct-c2-split-2': { total: 250 },
          },
        },
      })
    ).toEqual(true);
  });
});

describe('ballot count summary text', () => {
  test('unlocked mode', async () => {
    apiMock.expectGetCastVoteRecordFileMode('unlocked');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(0);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings();

    renderInAppContext(<ReportsScreen />, {
      electionDefinition,
      apiMock,
    });

    await screen.findByText(hasTextAcrossElements('Ballot Count: 0'));
  });

  test('"official" mode', async () => {
    apiMock.expectGetCastVoteRecordFileMode('official');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(3000);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings();

    renderInAppContext(<ReportsScreen />, {
      electionDefinition,
      apiMock,
    });

    await screen.findByText(hasTextAcrossElements('Ballot Count: 3,000'));
  });

  test('"test" mode', async () => {
    apiMock.expectGetCastVoteRecordFileMode('test');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(3000);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings();

    renderInAppContext(<ReportsScreen />, {
      electionDefinition,
      apiMock,
    });

    await screen.findByText(hasTextAcrossElements('Test Ballot Count: 3,000'));
  });
});

describe('voter turnout report link', () => {
  test('shown when election package has registered voter counts', async () => {
    apiMock.expectGetCastVoteRecordFileMode('test');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(3000);
    apiMock.expectGetRegisteredVoterCounts({
      'precinct-1': { total: 100 },
      'precinct-2': { total: 200 },
    });
    apiMock.expectGetSystemSettings();

    renderInAppContext(<ReportsScreen />, {
      electionDefinition,
      apiMock,
    });

    await screen.findButton('Unofficial Voter Turnout Report');
  });

  test('uses official prefix when results are official', async () => {
    apiMock.expectGetCastVoteRecordFileMode('official');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(3000);
    apiMock.expectGetRegisteredVoterCounts({
      'precinct-1': { total: 100 },
      'precinct-2': { total: 200 },
    });
    apiMock.expectGetSystemSettings();

    renderInAppContext(<ReportsScreen />, {
      electionDefinition,
      apiMock,
      isOfficialResults: true,
    });

    await screen.findButton('Official Voter Turnout Report');
  });

  test('not shown when election package has no registered voter counts', async () => {
    apiMock.expectGetCastVoteRecordFileMode('test');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(3000);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings();

    renderInAppContext(<ReportsScreen />, {
      electionDefinition,
      apiMock,
    });

    await screen.findButton('Full Election Tally Report');
    expect(
      screen.queryByText('Unofficial Voter Turnout Report')
    ).not.toBeInTheDocument();
  });
});

describe('showing WIA report link', () => {
  const BUTTON_TEXT = 'Write-In Adjudication Report';

  test('shown when election has write-in contests', async () => {
    apiMock.expectGetCastVoteRecordFileMode('test');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(3000);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings();

    renderInAppContext(<ReportsScreen />, {
      electionDefinition,
      apiMock,
    });

    await screen.findButton(BUTTON_TEXT);
  });

  test('heading shows Official prefix when results are official', async () => {
    apiMock.expectGetCastVoteRecordFileMode('official');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(3000);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings();

    renderInAppContext(<ReportsScreen />, {
      electionDefinition,
      apiMock,
      isOfficialResults: true,
    });

    await screen.findByRole('heading', { name: 'Official Write-In Reports' });
  });

  test('not shown when election does not have write-in contests', async () => {
    apiMock.expectGetCastVoteRecordFileMode('test');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(3000);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings();

    const electionDefinitionWithoutWriteIns: ElectionDefinition = {
      ...electionDefinition,
      election: {
        ...electionDefinition.election,
        contests: electionDefinition.election.contests.map((contest) => {
          if (contest.type === 'candidate') {
            return {
              ...contest,
              allowWriteIns: false,
            };
          }

          return contest;
        }),
      },
    };

    renderInAppContext(<ReportsScreen />, {
      electionDefinition: electionDefinitionWithoutWriteIns,
      apiMock,
    });

    await screen.findButton('Full Election Tally Report');
    expect(screen.queryByText(BUTTON_TEXT)).not.toBeInTheDocument();
  });
});

describe('Send Tally Reports link', () => {
  test('shown when quickResultsReportingUrl is configured', async () => {
    apiMock.expectGetCastVoteRecordFileMode('test');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(3000);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings({
      ...DEFAULT_SYSTEM_SETTINGS,
      quickResultsReportingUrl: 'https://results.example.com',
    });

    renderInAppContext(<ReportsScreen />, {
      electionDefinition,
      apiMock,
    });

    await screen.findButton('Send Tally Reports');
  });

  test('not shown when quickResultsReportingUrl is not configured', async () => {
    apiMock.expectGetCastVoteRecordFileMode('test');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(3000);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings();

    renderInAppContext(<ReportsScreen />, {
      electionDefinition,
      apiMock,
    });

    await screen.findButton('Full Election Tally Report');
    expect(screen.queryByText('Send Tally Reports')).not.toBeInTheDocument();
  });
});

describe('polls close time enforcement', () => {
  const POLLS_CLOSE_TIME = '23:00:00';
  const systemSettingsWithBlock: SystemSettings = {
    ...DEFAULT_SYSTEM_SETTINGS,
    disallowVxAdminTabulationBeforeElectionDayPollsCloseTime: true,
    electionDayPollsCloseTime: POLLS_CLOSE_TIME,
  };

  test('in official mode before polls close: tally/WIA/official sections hidden, callout shown', async () => {
    apiMock.expectGetCastVoteRecordFileMode('official');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(0);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings(systemSettingsWithBlock);

    renderInAppContext(<ReportsScreen />, { electionDefinition, apiMock });

    await screen.findByRole('heading', { name: 'Polls Still Open' });
    screen.getByText(/Reports containing vote totals are unavailable until/);
    expect(
      screen.queryByRole('button', { name: 'Full Election Tally Report' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: 'Unofficial Write-In Adjudication Report',
      })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: 'Mark Election Results as Official',
      })
    ).not.toBeInTheDocument();
  });

  test('ballot count reports remain visible before polls close', async () => {
    apiMock.expectGetCastVoteRecordFileMode('official');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(0);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings(systemSettingsWithBlock);

    renderInAppContext(<ReportsScreen />, { electionDefinition, apiMock });

    await screen.findByRole('heading', { name: 'Polls Still Open' });
    expect(screen.getButton('Precinct Ballot Count Report')).toBeEnabled();
    expect(screen.getButton('Voting Method Ballot Count Report')).toBeEnabled();
    expect(screen.getButton('Ballot Count Report Builder')).toBeEnabled();
  });

  test('all reports and official button shown after polls close time', async () => {
    vi.setSystemTime(new Date('2021-09-08T23:30:00'));
    apiMock.expectGetCastVoteRecordFileMode('official');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(0);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings(systemSettingsWithBlock);

    renderInAppContext(<ReportsScreen />, { electionDefinition, apiMock });

    await screen.findButton('Full Election Tally Report');
    expect(
      screen.queryByRole('heading', { name: 'Polls Still Open' })
    ).not.toBeInTheDocument();
    screen.getByRole('button', { name: 'Mark Election Results as Official' });
  });

  test('all reports shown when setting is not enabled', async () => {
    apiMock.expectGetCastVoteRecordFileMode('official');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(0);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings();

    renderInAppContext(<ReportsScreen />, { electionDefinition, apiMock });

    await screen.findButton('Full Election Tally Report');
    expect(
      screen.queryByRole('heading', { name: 'Polls Still Open' })
    ).not.toBeInTheDocument();
  });

  test('in test mode: all reports shown and test mode callout displayed', async () => {
    apiMock.expectGetCastVoteRecordFileMode('test');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(0);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings(systemSettingsWithBlock);

    renderInAppContext(<ReportsScreen />, { electionDefinition, apiMock });

    await screen.findButton('Full Election Tally Report');
    expect(screen.getButton('Full Election Tally Report')).toBeEnabled();
    expect(screen.getButton('Write-In Adjudication Report')).toBeEnabled();
    expect(screen.getButton('Mark Election Results as Official')).toBeEnabled();
    screen.getByText(/Test cast vote records are currently loaded/);
    expect(
      screen.queryByRole('heading', { name: 'Polls Still Open' })
    ).not.toBeInTheDocument();
  });

  test('testmode callout not shown when setting is not enabled', async () => {
    apiMock.expectGetCastVoteRecordFileMode('test');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(0);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings();

    renderInAppContext(<ReportsScreen />, { electionDefinition, apiMock });

    await screen.findButton('Full Election Tally Report');
    expect(
      screen.queryByText(/Test cast vote records are currently loaded/)
    ).not.toBeInTheDocument();
  });

  test('automatically shows reports when polls close time passes', async () => {
    vi.setSystemTime(new Date('2021-09-08T22:59:00')); // 1 minute before close
    apiMock.expectGetCastVoteRecordFileMode('official');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(0);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings(systemSettingsWithBlock);

    renderInAppContext(<ReportsScreen />, { electionDefinition, apiMock });

    await screen.findByRole('heading', { name: 'Polls Still Open' });

    vi.setSystemTime(new Date('2021-09-08T23:00:01'));
    await vi.runOnlyPendingTimersAsync();

    await screen.findButton('Full Election Tally Report');
    expect(
      screen.queryByRole('heading', { name: 'Polls Still Open' })
    ).not.toBeInTheDocument();
  });

  test('testmode callout not shown when polls close time is not configured', async () => {
    apiMock.expectGetCastVoteRecordFileMode('test');
    apiMock.expectGetManualResultsMetadata([]);
    apiMock.expectGetTotalBallotCount(0);
    apiMock.expectGetRegisteredVoterCounts(null);
    apiMock.expectGetSystemSettings({
      ...DEFAULT_SYSTEM_SETTINGS,
      disallowVxAdminTabulationBeforeElectionDayPollsCloseTime: true,
    });

    renderInAppContext(<ReportsScreen />, { electionDefinition, apiMock });

    await screen.findButton('Full Election Tally Report');
    expect(
      screen.queryByText(/Test cast vote records are currently loaded/)
    ).not.toBeInTheDocument();
  });
});
