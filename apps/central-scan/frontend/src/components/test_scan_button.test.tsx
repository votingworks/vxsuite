import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { deferred } from '@votingworks/basics';
import type { ScanDiagnosticOutcome } from '@votingworks/central-scan-backend';
import { type ApiMock, createApiMock } from '../../test/api.tsx';
import { mockStatus } from '../../test/fixtures.ts';
import { screen } from '../../test/react_testing_library.tsx';
import { renderInAppContext } from '../../test/render_in_app_context.tsx';
import { TestScanButton } from './test_scan_button.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  vi.restoreAllMocks();
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.assertComplete();
});

test('disabled behavior', async () => {
  apiMock.setStatus(mockStatus({}, { state: 'idle' }));
  renderInAppContext(<TestScanButton />, { apiMock });
  const button = screen.getButton('Perform Test Scan');
  expect(button).toBeDisabled();
  await vi.waitFor(() => {
    expect(button).toBeEnabled();
  });

  apiMock.setStatus(mockStatus({ isScannerAttached: false }));
  await vi.waitFor(() => {
    expect(button).toBeDisabled();
  });

  apiMock.setStatus(mockStatus({}, { state: 'idle' }));
  await vi.waitFor(() => {
    expect(button).toBeEnabled();
  });

  apiMock.setStatus(mockStatus({}, { state: 'scanning', batchId: 'b1' }));
  await vi.waitFor(() => {
    expect(button).toBeDisabled();
  });

  apiMock.setStatus(mockStatus({}, { state: 'idle' }));
  await vi.waitFor(() => {
    expect(button).toBeEnabled();
  });

  await userEvent.click(button);
  await screen.findButton('Scan');

  apiMock.setStatus(mockStatus({ isScannerAttached: false }));
  await vi.waitFor(() => {
    expect(screen.queryButton('Scan')).not.toBeInTheDocument();
  });
  screen.getByText(/No scanner is currently detected/);
});

test('happy path', async () => {
  apiMock.setStatus(mockStatus({}, { state: 'idle' }));
  renderInAppContext(<TestScanButton />, { apiMock });
  const button = await screen.findButton('Perform Test Scan');
  await userEvent.click(button);
  screen.getByText('Test Scan Diagnostic');
  const { promise, resolve } = deferred<ScanDiagnosticOutcome>();
  apiMock.apiClient.performScanDiagnostic.expectCallWith().returns(promise);
  await userEvent.click(screen.getByText('Scan'));
  await screen.findByText('Scanning');
  resolve('pass');
  await screen.findByText('Test Scan Successful');
  await userEvent.click(screen.getByText('Close'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

test('fail because no paper', async () => {
  apiMock.setStatus(mockStatus({}, { state: 'idle' }));
  renderInAppContext(<TestScanButton />, { apiMock });
  const button = await screen.findButton('Perform Test Scan');
  await userEvent.click(button);
  screen.getByText('Test Scan Diagnostic');
  apiMock.apiClient.performScanDiagnostic.expectCallWith().resolves('no-paper');
  await userEvent.click(screen.getByText('Scan'));
  await screen.findByText(/no paper was detected/);
});

test('fail because no bad image', async () => {
  apiMock.setStatus(mockStatus({}, { state: 'idle' }));
  renderInAppContext(<TestScanButton />, { apiMock });
  const button = await screen.findButton('Perform Test Scan');
  await userEvent.click(button);
  screen.getByText('Test Scan Diagnostic');
  apiMock.apiClient.performScanDiagnostic.expectCallWith().resolves('fail');
  await userEvent.click(screen.getByText('Scan'));
  await screen.findByText(/Defects were detected/);
});
