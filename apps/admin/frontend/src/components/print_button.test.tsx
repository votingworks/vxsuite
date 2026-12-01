import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { screen, within, act } from '../../test/react_testing_library.tsx';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../../test/helpers/mock_api_client.ts';
import { PrintButton } from './print_button.tsx';

vi.useFakeTimers({
  shouldAdvanceTime: true,
});

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
});

test('happy path flow', async () => {
  const mockPrint = vi.fn();
  apiMock.setPrinterStatus({
    connected: true,
  });
  renderInAppContext(<PrintButton print={mockPrint}>Print</PrintButton>, {
    apiMock,
  });
  await vi.waitFor(() => expect(screen.getButton('Print')).not.toBeDisabled());

  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  await userEvent.click(screen.getButton('Print'));
  await within(screen.getByRole('alertdialog')).findByText('Printing');
  expect(mockPrint).toHaveBeenCalledTimes(1);
  act(() => {
    vi.advanceTimersByTime(3000);
  });
  await vi.waitFor(() => {
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

test('prompts user to attach printer if not connected', async () => {
  const mockPrint = vi.fn();
  apiMock.setPrinterStatus({
    connected: false,
  });
  renderInAppContext(<PrintButton print={mockPrint}>Print</PrintButton>, {
    apiMock,
  });
  await vi.waitFor(() => expect(screen.getButton('Print')).not.toBeDisabled());

  // try printing and give up (press "Close")
  await userEvent.click(screen.getButton('Print'));
  let modal = screen.getByRole('alertdialog');
  within(modal).getByText('The printer is not connected.');
  expect(mockPrint).not.toHaveBeenCalled();
  expect(within(modal).getButton('Continue')).toBeDisabled();
  await userEvent.click(within(modal).getButton('Close'));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

  // try printing and connect printer (press "Continue")
  await userEvent.click(screen.getButton('Print'));
  modal = screen.getByRole('alertdialog');
  expect(within(modal).getButton('Continue')).toBeDisabled();
  apiMock.setPrinterStatus({
    connected: true,
  });
  await vi.waitFor(() => {
    expect(within(modal).getButton('Continue')).not.toBeDisabled();
  });
  await userEvent.click(within(modal).getButton('Continue'));
  await screen.findByText('Printing');
  expect(mockPrint).toHaveBeenCalledTimes(1);
});

test('has option to not show the default progress modal', async () => {
  const mockPrint = vi.fn();
  apiMock.setPrinterStatus({
    connected: true,
  });
  renderInAppContext(
    <PrintButton print={mockPrint} useDefaultProgressModal={false}>
      Print
    </PrintButton>,
    { apiMock }
  );
  await vi.waitFor(() => expect(screen.getButton('Print')).not.toBeDisabled());

  await userEvent.click(screen.getButton('Print'));
  expect(mockPrint).toHaveBeenCalled();
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(screen.queryByText('Printing')).not.toBeInTheDocument();
});
