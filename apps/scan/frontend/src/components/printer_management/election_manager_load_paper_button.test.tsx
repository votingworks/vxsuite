import { beforeEach, afterEach, expect, test } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { err } from '@votingworks/basics';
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
  ElectionManagerLoadPaperButton,
  type ElectionManagerLoadPaperButtonProps,
} from './election_manager_load_paper_button.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
  apiMock.expectGetConfig();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

function renderButton(
  props: Partial<ElectionManagerLoadPaperButtonProps> = {}
) {
  return render(
    provideApi(
      apiMock,
      <ElectionManagerLoadPaperButton isPrimary={false} {...props} />
    )
  );
}

async function openModal() {
  const loadPaperButton = screen.getButton('Load Paper');
  await waitFor(() => {
    expect(loadPaperButton).toBeEnabled();
  });
  await userEvent.click(loadPaperButton);
}

test('happy path', async () => {
  apiMock.setPrinterStatus();
  renderButton({ isPrimary: true });

  await openModal();

  await screen.findByRole('alertdialog');
  screen.getByText('Remove Paper Roll Holder');

  apiMock.setPrinterStatus({ state: 'cover-open' });
  await screen.findByText('Load New Paper Roll');

  apiMock.setPrinterStatus({ state: 'idle' });
  await screen.findByText('Paper Detected');

  const testPrint = apiMock.expectPrintTestPage();
  screen.getButton('Cancel'); // option to cancel is there
  await userEvent.click(screen.getButton('Print Test Page'));

  await screen.findByText('Printing');

  testPrint.resolve();
  await screen.findByText('Test Page Printed');

  apiMock.expectLogTestPrintOutcome('pass');
  await userEvent.click(screen.getButton('Pass'));
  await waitFor(() => {
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

test('button disabled in case of printer error', async () => {
  apiMock.setPrinterStatus();
  renderButton();

  const loadPaperButton = screen.getButton('Load Paper');
  await waitFor(() => {
    expect(loadPaperButton).toBeEnabled();
  });

  apiMock.setPrinterStatus({ state: 'error', type: 'disconnected' });
  await waitFor(() => {
    expect(loadPaperButton).toBeDisabled();
  });
});

test('error or user error during loading flow', async () => {
  apiMock.setPrinterStatus();
  renderButton();

  await openModal();

  await screen.findByRole('alertdialog');
  screen.getByText('Remove Paper Roll Holder');
  apiMock.setPrinterStatus({ state: 'cover-open' });
  await screen.findByText('Load New Paper Roll');

  apiMock.setPrinterStatus({ state: 'no-paper' });
  await screen.findByText('No Paper Detected');

  apiMock.setPrinterStatus({ state: 'error', type: 'disconnected' });
  await screen.findByText('Printer Error');
});

test('hardware error on test print', async () => {
  apiMock.setPrinterStatus();
  renderButton({ isPrimary: true });

  await openModal();
  await screen.findByRole('alertdialog');
  screen.getByText('Remove Paper Roll Holder');
  apiMock.setPrinterStatus({ state: 'cover-open' });
  await screen.findByText('Load New Paper Roll');
  apiMock.setPrinterStatus({ state: 'idle' });
  await screen.findByText('Paper Detected');

  const testPrint = apiMock.expectPrintTestPage(
    err({
      state: 'error',
      type: 'disconnected',
    })
  );
  await userEvent.click(screen.getButton('Print Test Page'));
  await screen.findByText('Printing');

  testPrint.resolve();
  await screen.findByText('Printer Error');
});

test('out of paper on test print', async () => {
  apiMock.setPrinterStatus();
  renderButton({ isPrimary: true });

  await openModal();
  await screen.findByRole('alertdialog');
  screen.getByText('Remove Paper Roll Holder');
  apiMock.setPrinterStatus({ state: 'cover-open' });
  await screen.findByText('Load New Paper Roll');
  apiMock.setPrinterStatus({ state: 'idle' });
  await screen.findByText('Paper Detected');

  const testPrint = apiMock.expectPrintTestPage(
    err({
      state: 'no-paper',
    })
  );
  await userEvent.click(screen.getButton('Print Test Page'));
  await screen.findByText('Printing');

  testPrint.resolve();
  await screen.findByText('Print Failed');

  await userEvent.click(screen.getButton('Retry'));
  await screen.findByText('Remove Paper Roll Holder');
});
