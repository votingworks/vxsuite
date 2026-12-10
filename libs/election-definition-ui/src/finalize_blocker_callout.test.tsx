import { afterEach, beforeEach, expect, test } from 'vitest';
import { DateWithoutTime } from '@votingworks/basics';
import type { ElectionInfo } from '@votingworks/election-definition-backend';
import { type BallotStyle, LanguageCode } from '@votingworks/types';
import {
  createMockApiClient,
  createTestQueryClient,
  type MockApiClient,
  provideApi,
} from '../test/api_helpers.tsx';
import { render, screen, waitFor } from '../test/react_testing_library.ts';
import {
  FinalizeBlockerStatus,
  StatusCallout,
} from './finalize_blocker_callout.tsx';

const electionId = 'election-1';

const electionInfo: ElectionInfo = {
  electionId,
  type: 'general',
  primaryType: null,
  date: new DateWithoutTime('2026-11-03'),
  title: 'General Election',
  state: 'DEMO',
  jurisdictionName: 'Demo County',
  seal: '',
  languageCodes: [LanguageCode.ENGLISH],
};

const ballotStyle: BallotStyle = {
  id: '1_en',
  groupId: '1',
  precincts: ['precinct-1'],
  districts: ['district-1'],
  languages: [LanguageCode.ENGLISH],
};

let apiMock: MockApiClient;

beforeEach(() => {
  apiMock = createMockApiClient();
});

afterEach(() => {
  apiMock.assertComplete();
});

function expectFinalizeBlockerQueries(ballotStyles: BallotStyle[]) {
  apiMock.getElectionInfo.expectCallWith({ electionId }).resolves(electionInfo);
  apiMock.getStateFeatures.expectCallWith({ electionId }).resolves({});
  apiMock.listBallotStyles
    .expectCallWith({ electionId })
    .resolves(ballotStyles);
  apiMock.listContests.expectCallWith({ electionId }).resolves([]);
  apiMock.listPrecincts.expectCallWith({ electionId }).resolves([]);
  apiMock.getRegisteredVoterCounts.expectCallWith({ electionId }).resolves({});
  apiMock.listPollingPlaces.expectCallWith({ electionId }).resolves([]);
}

test('FinalizeBlockerStatus explains what blocks finalizing', async () => {
  expectFinalizeBlockerQueries([]);
  render(
    provideApi(
      apiMock,
      <FinalizeBlockerStatus electionId={electionId} appName="VxAdmin" />
    )
  );

  await screen.findByRole('heading', { name: 'Ballots Incomplete' });
  screen.getByText(
    'VxAdmin will create ballot styles for your election once you have created districts, precincts, and contests.'
  );
});

test('FinalizeBlockerStatus shows nothing when nothing blocks finalizing', async () => {
  expectFinalizeBlockerQueries([ballotStyle]);
  const { container } = render(
    provideApi(
      apiMock,
      <FinalizeBlockerStatus electionId={electionId} appName="VxAdmin" />
    )
  );

  await waitFor(() => apiMock.assertComplete());
  expect(container).toBeEmptyDOMElement();
});

test('FinalizeBlockerStatus warns about a system limit violation once it loads', async () => {
  expectFinalizeBlockerQueries([ballotStyle]);
  const violation = {
    limitScope: 'contest',
    limitType: 'candidates',
    valueExceedingLimit: 101,
    contestId: 'mayor',
  } as const;
  const queryClient = createTestQueryClient();
  const { rerender } = render(
    provideApi(
      apiMock,
      <FinalizeBlockerStatus
        electionId={electionId}
        appName="VxAdmin"
        systemLimitViolationQuery={{ isSuccess: false }}
      />,
      { queryClient }
    )
  );
  await waitFor(() => apiMock.assertComplete());
  expect(
    screen.queryByRole('heading', { name: 'Election Exceeds System Limits' })
  ).not.toBeInTheDocument();

  rerender(
    provideApi(
      apiMock,
      <FinalizeBlockerStatus
        electionId={electionId}
        appName="VxAdmin"
        systemLimitViolationQuery={{ isSuccess: true, data: violation }}
      />,
      { queryClient }
    )
  );
  await screen.findByRole('heading', {
    name: 'Election Exceeds System Limits',
  });
  screen.getByText(
    'Number of candidates in contest mayor (101) exceeds system limit of 100. Edit the election to stay within system limits before finalizing.'
  );
});

test('StatusCallout shows its title, content and action without an icon', () => {
  render(
    <StatusCallout
      color="primary"
      title="Status"
      action={<button type="button">Act</button>}
    >
      Details
    </StatusCallout>
  );

  screen.getByRole('heading', { name: 'Status' });
  screen.getByText('Details');
  screen.getButton('Act');
});
