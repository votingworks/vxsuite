import { expect, test } from 'vitest';
import type { FinalizeBlocker } from '@votingworks/election-definition-ui';
import { userEvent } from '@testing-library/user-event';
import { sleep } from '@votingworks/basics';
import { createMemoryHistory } from 'history';
import { routes } from './routes.ts';
import { withRoute } from '../test/routing_helpers.tsx';
import {
  createMockApiClient,
  type MockApiClient,
  provideApi,
} from '../test/api_helpers.tsx';
import { render, screen, within } from '../test/react_testing_library.ts';
import { BallotsStatus } from './ballots_status.tsx';

const electionId = 'election-1';

test('shows what blocks finalizing', async () => {
  const api = createMockApiClient();
  mockFinalizedAt(api, null);
  mockApprovedAt(api, null);
  mockStateFeatures(api, {});
  mockFinalizeBlocker(api, {
    title: 'Ballots Incomplete',
    message: 'Create ballot styles first.',
  });

  renderUi(api);

  const soleHeading = await screen.findByRole('heading');
  api.assertComplete();

  expect(soleHeading).toHaveTextContent('Ballots Incomplete');
  screen.getByText('Create ballot styles first.');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('ballots ready to finalize', async () => {
  const api = createMockApiClient();
  mockFinalizedAt(api, null);
  mockApprovedAt(api, null);
  mockStateFeatures(api, {});
  mockFinalizeBlocker(api, null);

  renderUi(api);

  const soleHeading = await screen.findByRole('heading');
  api.assertComplete();

  expect(soleHeading).toHaveTextContent('Ballots Not Finalized');
  await userEvent.click(screen.getButton(/finalize/i));
  const confirmModal = screen.getByRole('alertdialog');

  api.finalizeBallots.expectCallWith({ electionId }).resolves();
  mockFinalizedAt(api, new Date());
  mockApprovedAt(api, null);

  await userEvent.click(within(confirmModal).getButton(/finalize/i));

  await sleep(0);
  api.assertComplete();
});

test('start finalize and cancel', async () => {
  const api = createMockApiClient();
  mockFinalizedAt(api, null);
  mockApprovedAt(api, null);
  mockStateFeatures(api, {});
  mockFinalizeBlocker(api, null);

  renderUi(api);

  await screen.findByRole('heading', { name: 'Ballots Not Finalized' });
  api.assertComplete();

  await userEvent.click(screen.getButton(/finalize/i));
  const confirmModal = screen.getByRole('alertdialog');

  await userEvent.click(within(confirmModal).getButton(/cancel/i));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

  api.assertComplete();
});

test('start finalize and confirm', async () => {
  const api = createMockApiClient();
  mockFinalizedAt(api, null);
  mockApprovedAt(api, null);
  mockStateFeatures(api, {});
  mockFinalizeBlocker(api, null);

  renderUi(api);

  await screen.findByRole('heading', { name: 'Ballots Not Finalized' });
  api.assertComplete();

  await userEvent.click(screen.getButton(/finalize/i));
  const confirmModal = screen.getByRole('alertdialog');

  api.finalizeBallots.expectCallWith({ electionId }).resolves();
  mockFinalizedAt(api, new Date());
  mockApprovedAt(api, null);

  await userEvent.click(within(confirmModal).getButton(/finalize/i));

  await sleep(0);
  api.assertComplete();
});

test.each([false, true])(
  'finalize confirmation modal text - is post-finalize change fee warning enabled: %s',
  async (isPostFinalizeChangeFeeWarningEnabled) => {
    const api = createMockApiClient();
    mockFinalizedAt(api, null);
    mockApprovedAt(api, null);
    mockStateFeatures(api, {
      POST_FINALIZE_CHANGE_FEE_WARNING: isPostFinalizeChangeFeeWarningEnabled,
    });
    mockFinalizeBlocker(api, null);

    renderUi(api);

    await screen.findByRole('heading', { name: 'Ballots Not Finalized' });
    await userEvent.click(screen.getButton(/finalize/i));

    const modal = await screen.findByRole('alertdialog');
    within(modal).getByText(
      'Once ballots are finalized, the election may not be edited further.'
    );
    const warningText = 'Requesting a change after finalizing may incur a fee.';
    if (isPostFinalizeChangeFeeWarningEnabled) {
      within(modal).getByText(warningText);
    } else {
      expect(within(modal).queryByText(warningText)).not.toBeInTheDocument();
    }
  }
);

test('ballots finalized', async () => {
  const api = createMockApiClient();
  mockFinalizedAt(api, new Date());
  mockApprovedAt(api, null);
  mockStateFeatures(api, {});
  mockFinalizeBlocker(api, null);

  renderUi(api);

  const soleHeading = await screen.findByRole('heading');
  api.assertComplete();

  expect(soleHeading).toHaveTextContent('Ballots Finalized');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('ballots approved', async () => {
  const api = createMockApiClient();
  mockFinalizedAt(api, new Date());
  mockApprovedAt(api, new Date());
  mockStateFeatures(api, {});
  mockFinalizeBlocker(api, null);

  const { history } = renderUi(api);

  const soleHeading = await screen.findByRole('heading');
  api.assertComplete();

  expect(soleHeading).toHaveTextContent('Ready for Download');
  const downloadsLink = screen.getButton(/downloads/i);

  await userEvent.click(downloadsLink);

  const downloadsUrlPath = routes.election(electionId).downloads.path;
  expect(history.location.pathname).toEqual(downloadsUrlPath);
});

function mockApprovedAt(api: MockApiClient, date: Date | null) {
  api.getBallotsApprovedAt.expectCallWith({ electionId }).resolves(date);
}

function mockFinalizedAt(api: MockApiClient, date: Date | null) {
  api.getBallotsFinalizedAt.expectCallWith({ electionId }).resolves(date);
}

function mockStateFeatures(
  api: MockApiClient,
  features: Record<string, boolean>
) {
  api.getStateFeatures.expectCallWith({ electionId }).resolves(features);
}

function mockFinalizeBlocker(
  api: MockApiClient,
  finalizeBlocker: FinalizeBlocker | null
) {
  api.getFinalizeBlocker
    .expectCallWith({ electionId })
    .resolves(finalizeBlocker);
}

function renderUi(api: MockApiClient) {
  const paramPath = routes.election(':electionId').ballots.root.path;
  const { path } = routes.election(electionId).ballots.root;
  const history = createMemoryHistory({ initialEntries: [path] });

  const result = render(
    provideApi(api, withRoute(<BallotsStatus />, { history, paramPath, path }))
  );

  return { history, result };
}
