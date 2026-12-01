import { beforeEach, afterEach, test, expect } from 'vitest';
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
import { PrintTestPageButton } from './print_test_page_button.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
  apiMock.expectGetConfig();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

function renderButton() {
  return render(provideApi(apiMock, <PrintTestPageButton />));
}

test('successful print', async () => {
  apiMock.setPrinterStatus();
  renderButton();

  const testPrint = apiMock.expectPrintTestPage();
  await userEvent.click(await screen.findButton('Print Test Page'));

  await screen.findByText('Printing');

  testPrint.resolve();
  await screen.findByText('Test Page Printed');

  apiMock.expectLogTestPrintOutcome('pass');
  await userEvent.click(screen.getButton('Pass'));

  await waitFor(() => {
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

test('completed print that user indicates is a failure', async () => {
  apiMock.setPrinterStatus();
  renderButton();

  const testPrint = apiMock.expectPrintTestPage();
  await userEvent.click(await screen.findButton('Print Test Page'));

  await screen.findByText('Printing');

  testPrint.resolve();
  await screen.findByText('Test Page Printed');

  apiMock.expectLogTestPrintOutcome('fail');
  await userEvent.click(screen.getButton('Fail'));
  await screen.findByText('Test Print Failed');

  await userEvent.click(screen.getButton('Close'));
  await waitFor(() => {
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

test('out of paper / misaligned print', async () => {
  apiMock.setPrinterStatus();
  renderButton();

  const testPrint = apiMock.expectPrintTestPage(err({ state: 'no-paper' }));
  await userEvent.click(await screen.findButton('Print Test Page'));

  await screen.findByText('Printing');

  testPrint.resolve();
  await screen.findByText('Print Failed');
});

test('printer error during print', async () => {
  apiMock.setPrinterStatus();
  renderButton();

  const testPrint = apiMock.expectPrintTestPage(
    err({ state: 'error', type: 'disconnected' })
  );
  await userEvent.click(await screen.findButton('Print Test Page'));

  await screen.findByText('Printing');

  testPrint.resolve();
  await screen.findByText('Printer Error');
});

test('button disabled if printer not idle', async () => {
  apiMock.setPrinterStatus({ state: 'no-paper' });
  renderButton();

  expect(await screen.findButton('Print Test Page')).toBeDisabled();
});
