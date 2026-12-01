import { beforeEach, afterEach, vi, test, expect } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import {
  type ApiMock,
  createApiMock,
  provideApi,
} from '../../../test/helpers/mock_api_client.tsx';
import {
  render,
  screen,
  waitFor,
} from '../../../test/react_testing_library.tsx';
import {
  PollWorkerLoadAndReprintButton,
  type PollWorkerLoadAndReprintButtonProps,
} from './poll_worker_load_and_reprint_button.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
  apiMock.expectGetConfig();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

function renderButton(
  props: Partial<PollWorkerLoadAndReprintButtonProps> = {}
) {
  return render(
    provideApi(
      apiMock,
      <PollWorkerLoadAndReprintButton
        reprint={vi.fn()}
        reprintText="Reprint"
        {...props}
      />
    )
  );
}

test('with paper loaded, simply a reprint button', async () => {
  apiMock.setPrinterStatus();
  const reprint = vi.fn();
  renderButton({ reprint });

  await userEvent.click(await screen.findButton('Reprint'));

  expect(reprint).toHaveBeenCalled();
});

test('button disabled by prop', async () => {
  apiMock.setPrinterStatus();
  renderButton({ disablePrinting: true });

  await waitFor(() => {
    apiMock.mockApiClient.assertComplete();
  });

  expect(await screen.findButton('Reprint')).toBeDisabled();
});

test('button disabled by error status', async () => {
  apiMock.setPrinterStatus({ state: 'error', type: 'disconnected' });
  renderButton();

  await waitFor(() => {
    apiMock.mockApiClient.assertComplete();
  });

  expect(await screen.findButton('Reprint')).toBeDisabled();
});

test('load paper flow enabled in cover open state', async () => {
  apiMock.setPrinterStatus({ state: 'cover-open' });
  renderButton();

  await screen.findButton('Load Paper');
});

test('happy path (if loading paper)', async () => {
  apiMock.setPrinterStatus({ state: 'no-paper' });
  renderButton();

  await userEvent.click(await screen.findButton('Load Paper'));
  await screen.findByRole('alertdialog');
  screen.getByText('Remove Paper Roll Holder');

  apiMock.setPrinterStatus({ state: 'cover-open' });
  await screen.findByText('Load New Paper Roll');

  apiMock.setPrinterStatus({ state: 'idle' });
  await screen.findByText('Paper Detected');

  await userEvent.click(screen.getButton('Close'));
  await waitFor(() => {
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  await screen.findButton('Reprint');
});

test('error or user error during loading flow', async () => {
  apiMock.setPrinterStatus({ state: 'no-paper' });
  renderButton();

  await userEvent.click(await screen.findButton('Load Paper'));
  await screen.findByRole('alertdialog');
  screen.getByText('Remove Paper Roll Holder');
  await screen.findByRole('alertdialog');
  screen.getByText('Remove Paper Roll Holder');
  apiMock.setPrinterStatus({ state: 'cover-open' });
  await screen.findByText('Load New Paper Roll');

  apiMock.setPrinterStatus({ state: 'no-paper' });
  await screen.findByText('No Paper Detected');

  apiMock.setPrinterStatus({ state: 'error', type: 'disconnected' });
  await screen.findByText('Printer Error');

  await userEvent.click(screen.getButton('Close'));
});

test('cancel loading flow', async () => {
  apiMock.setPrinterStatus({ state: 'no-paper' });
  renderButton();

  await userEvent.click(await screen.findButton('Load Paper'));
  await screen.findByRole('alertdialog');
  screen.getByText('Remove Paper Roll Holder');

  await userEvent.click(screen.getButton('Cancel'));
  await waitFor(() => {
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});
