import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { electionFamousNames2021Fixtures } from '@votingworks/fixtures';
import { DEFAULT_SYSTEM_SETTINGS } from '@votingworks/types';
import { userEvent } from '@testing-library/user-event';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';
import {
  MARK_RESULTS_OFFICIAL_BUTTON_TEXT,
  MarkResultsOfficialButton,
} from './mark_official_button.tsx';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import { screen, within } from '../../test/react_testing_library.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
  vi.useRealTimers();
});

test('mark results as official', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.expectGetManualResultsMetadata([]);
  apiMock.expectGetSystemSettings();

  renderInAppContext(<MarkResultsOfficialButton />, {
    electionDefinition,
    apiMock,
    isOfficialResults: false,
  });

  await vi.waitFor(() => {
    expect(screen.getButton(MARK_RESULTS_OFFICIAL_BUTTON_TEXT)).toBeEnabled();
  });

  // open and close modal
  await userEvent.click(screen.getButton(MARK_RESULTS_OFFICIAL_BUTTON_TEXT));
  let modal = await screen.findByRole('alertdialog');
  await userEvent.click(within(modal).getButton('Cancel'));
  await vi.waitFor(() => expect(modal).not.toBeInTheDocument());

  // open and mark official
  await userEvent.click(screen.getButton(MARK_RESULTS_OFFICIAL_BUTTON_TEXT));
  modal = await screen.findByRole('alertdialog');
  apiMock.expectMarkResultsOfficial();
  await userEvent.click(
    within(modal).getButton(MARK_RESULTS_OFFICIAL_BUTTON_TEXT)
  );
  await vi.waitFor(() => expect(modal).not.toBeInTheDocument());
});

test('mark official results button disabled when no cvr files', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  apiMock.expectGetCastVoteRecordFileMode('unlocked'); // no CVR files
  apiMock.expectGetManualResultsMetadata([]); // no manual tallies either
  apiMock.expectGetSystemSettings();
  renderInAppContext(<MarkResultsOfficialButton />, {
    electionDefinition,
    apiMock,
  });

  // button only can be enabled after CVR file mode query completes
  await vi.waitFor(() => {
    apiMock.assertComplete();
  });

  expect(screen.getButton(MARK_RESULTS_OFFICIAL_BUTTON_TEXT)).toBeDisabled();
});

test('mark official results button disabled when already official', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.expectGetManualResultsMetadata([]);
  apiMock.expectGetSystemSettings();
  renderInAppContext(<MarkResultsOfficialButton />, {
    electionDefinition,
    apiMock,
    isOfficialResults: true,
  });

  // button only can be enabled after CVR file mode query completes
  await vi.waitFor(() => {
    apiMock.assertComplete();
  });

  expect(screen.getButton(MARK_RESULTS_OFFICIAL_BUTTON_TEXT)).toBeDisabled();
});

test('mark official results button enabled when manual tallies exist but no CVRs', async () => {
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  apiMock.expectGetCastVoteRecordFileMode('unlocked'); // no CVR files
  apiMock.expectGetSystemSettings();
  apiMock.expectGetManualResultsMetadata([
    {
      precinctId: 'precinct-1',
      ballotStyleGroupId: '1M',
      votingMethod: 'precinct',
      ballotCount: 100,
      createdAt: new Date().toISOString(),
      contestCount: 5,
      enteredContestCount: 5,
      invalidContestCount: 0,
    },
  ]); // has manual tallies
  renderInAppContext(<MarkResultsOfficialButton />, {
    electionDefinition,
    apiMock,
    isOfficialResults: false,
  });

  await vi.waitFor(() => {
    expect(screen.getButton(MARK_RESULTS_OFFICIAL_BUTTON_TEXT)).toBeEnabled();
  });
});

test('mark official results button disabled before polls close time in official mode', async () => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date('2020-11-03T22:22:00'),
  });
  const electionDefinition =
    electionFamousNames2021Fixtures.readElectionDefinition();
  apiMock.expectGetCastVoteRecordFileMode('official');
  apiMock.expectGetManualResultsMetadata([]);
  apiMock.expectGetSystemSettings({
    ...DEFAULT_SYSTEM_SETTINGS,
    disallowVxAdminTabulationBeforeElectionDayPollsCloseTime: true,
    electionDayPollsCloseTime: '23:00:00',
  });
  renderInAppContext(<MarkResultsOfficialButton />, {
    electionDefinition,
    apiMock,
    isOfficialResults: false,
  });

  await vi.waitFor(() => {
    expect(screen.getButton(MARK_RESULTS_OFFICIAL_BUTTON_TEXT)).toBeDisabled();
  });
});
