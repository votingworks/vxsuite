import { afterEach, beforeEach, expect, test } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import { type ApiMock, createApiMock } from '../../test/api.tsx';
import { screen, waitFor } from '../../test/react_testing_library.tsx';
import { DiscardedBatchesNotice } from './discarded_batches_notice.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
});

test('renders nothing when no batches were discarded', async () => {
  const { container } = renderInAppContext(<DiscardedBatchesNotice />, {
    apiMock,
  });
  await waitFor(() =>
    expect(apiMock.apiClient.getDiscardedBatches).toHaveBeenCalled()
  );
  expect(container).toBeEmptyDOMElement();
});

test('shows a single discarded sheet', async () => {
  apiMock.apiClient.getDiscardedBatches.mockResolvedValue({
    batchCount: 1,
    sheetCount: 1,
  });
  renderInAppContext(<DiscardedBatchesNotice />, { apiMock });
  await screen.findByText(
    'The in-progress batch was stopped unexpectedly and has been discarded. Its 1 sheet was not counted and must be rescanned.'
  );
});

test('shows a single sheet from several discarded batches', async () => {
  apiMock.apiClient.getDiscardedBatches.mockResolvedValue({
    batchCount: 2,
    sheetCount: 1,
  });
  renderInAppContext(<DiscardedBatchesNotice />, { apiMock });
  await screen.findByText(
    '2 in-progress batches were stopped unexpectedly and have been discarded. Their 1 sheet was not counted and must be rescanned.'
  );
});

test('shows sheets from several discarded batches', async () => {
  apiMock.apiClient.getDiscardedBatches.mockResolvedValue({
    batchCount: 2,
    sheetCount: 30,
  });
  renderInAppContext(<DiscardedBatchesNotice />, { apiMock });
  await screen.findByText(
    '2 in-progress batches were stopped unexpectedly and have been discarded. Their 30 sheets were not counted and must be rescanned.'
  );
});

test('shows discarded sheets and dismisses the notice', async () => {
  apiMock.apiClient.getDiscardedBatches.mockResolvedValue({
    batchCount: 1,
    sheetCount: 12,
  });
  renderInAppContext(<DiscardedBatchesNotice />, { apiMock });
  await screen.findByText(
    'The in-progress batch was stopped unexpectedly and has been discarded. Its 12 sheets were not counted and must be rescanned.'
  );

  apiMock.apiClient.dismissDiscardedBatches.expectCallWith().resolves();
  apiMock.apiClient.getDiscardedBatches.mockResolvedValue(null);
  await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  await waitFor(() =>
    expect(screen.queryByText(/must be rescanned/)).not.toBeInTheDocument()
  );
});
