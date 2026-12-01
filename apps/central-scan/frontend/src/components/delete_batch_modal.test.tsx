import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { type ApiMock, createApiMock, provideApi } from '../../test/api.tsx';
import { render, screen } from '../../test/react_testing_library.tsx';
import { DeleteBatchModal } from './delete_batch_modal.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  vi.restoreAllMocks();
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
});

test('allows canceling', async () => {
  const onClose = vi.fn();

  render(
    provideApi(
      apiMock,
      <DeleteBatchModal batchId="a" batchLabel="Batch 1" onClose={onClose} />
    )
  );

  await screen.findByText('Delete ‘Batch 1’');
  expect(onClose).not.toHaveBeenCalled();

  await userEvent.click(screen.getByText('Cancel'));
  expect(onClose).toHaveBeenCalled();
});

test('closes on success', async () => {
  const onClose = vi.fn();

  render(
    provideApi(
      apiMock,
      <DeleteBatchModal batchId="a" batchLabel="Batch 1" onClose={onClose} />
    )
  );

  await screen.findByText('Delete ‘Batch 1’');
  expect(onClose).not.toHaveBeenCalled();

  apiMock.expectDeleteBatch({ batchId: 'a' });
  await userEvent.click(screen.getByText('Delete Batch'));
  await vi.waitFor(() => {
    expect(onClose).toHaveBeenCalled();
  });
});
