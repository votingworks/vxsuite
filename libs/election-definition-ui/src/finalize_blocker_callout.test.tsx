import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  createMockApiClient,
  type MockApiClient,
  provideApi,
} from '../test/api_helpers.tsx';
import { render, screen, waitFor } from '../test/react_testing_library.ts';
import {
  FinalizeBlockerStatus,
  StatusCallout,
} from './finalize_blocker_callout.tsx';

const electionId = 'election-1';

let apiMock: MockApiClient;

beforeEach(() => {
  apiMock = createMockApiClient();
});

afterEach(() => {
  apiMock.assertComplete();
});

test('FinalizeBlockerStatus explains what blocks finalizing', async () => {
  apiMock.getFinalizeBlocker.expectCallWith({ electionId }).resolves({
    title: 'Ballots Incomplete',
    message: 'Create ballot styles first.',
  });
  render(
    provideApi(apiMock, <FinalizeBlockerStatus electionId={electionId} />)
  );

  await screen.findByRole('heading', { name: 'Ballots Incomplete' });
  screen.getByText('Create ballot styles first.');
});

test('FinalizeBlockerStatus shows nothing when nothing blocks finalizing', async () => {
  apiMock.getFinalizeBlocker.expectCallWith({ electionId }).resolves(null);
  const { container } = render(
    provideApi(apiMock, <FinalizeBlockerStatus electionId={electionId} />)
  );

  await waitFor(() => apiMock.assertComplete());
  expect(container).toBeEmptyDOMElement();
});

test('FinalizeBlockerStatus shows a warning blocker', async () => {
  apiMock.getFinalizeBlocker.expectCallWith({ electionId }).resolves({
    title: 'Election Exceeds System Limits',
    message: 'Too many candidates.',
    severity: 'warning',
  });
  render(
    provideApi(apiMock, <FinalizeBlockerStatus electionId={electionId} />)
  );

  await screen.findByRole('heading', {
    name: 'Election Exceeds System Limits',
  });
  screen.getByText('Too many candidates.');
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
