import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import { anyPollingPlace } from '@votingworks/types';
import { act, render, screen } from '../test/react_testing_library.tsx';

import { App } from './app.tsx';

import { advanceTimersAndPromises } from '../test/helpers/timers.ts';

import {
  type ApiMock,
  createApiMock,
} from '../test/helpers/mock_api_client.tsx';
import { INTERNAL_HARDWARE_POLLING_INTERVAL_MS } from './api.ts';

const NO_PRINTER_DETECTED_TEXT = 'No Printer Detected';

const electionGeneralDefinition = readElectionGeneralDefinition();
const pollingPlace = anyPollingPlace(electionGeneralDefinition.election);

let apiMock: ApiMock;

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
  });
  apiMock = createApiMock();
  apiMock.expectGetSystemSettings();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

const insertCardScreenText = 'Insert Card';
const lowTonerMessage = 'The printer is low on toner. Replace toner cartridge.';

describe('Displays setup warning messages and errors screens', () => {
  test('Displays internal connection problem if Accessible Controller connection is lost', async () => {
    apiMock.expectGetMachineConfig();
    apiMock.expectGetElectionRecord(electionGeneralDefinition);
    apiMock.expectGetElectionState({
      pollingPlaceId: pollingPlace.id,
      pollsState: 'polls_open',
    });

    render(<App apiClient={apiMock.mockApiClient} />);
    // Start on Insert Card screen
    await screen.findByText(insertCardScreenText);

    // Disconnect Accessible Controller
    act(() => {
      apiMock.setAccessibleControllerConnected(false);
    });
    await advanceTimersAndPromises(
      INTERNAL_HARDWARE_POLLING_INTERVAL_MS / 1000
    );
    await vi.waitFor(() => {
      screen.getByRole('heading', { name: /Internal Connection Problem/i });
      screen.getByText(/Accessible controller is disconnected\./i);
    });

    // Reconnect Accessible Controller
    act(() => {
      apiMock.setAccessibleControllerConnected(true);
    });
    await advanceTimersAndPromises(
      INTERNAL_HARDWARE_POLLING_INTERVAL_MS / 1000
    );
    await vi.waitFor(() => {
      screen.getByText(insertCardScreenText);
    });
  });

  test('Displays internal connection problem if PAT input connection is lost', async () => {
    apiMock.expectGetMachineConfig();
    apiMock.expectGetElectionRecord(electionGeneralDefinition);
    apiMock.expectGetElectionState({
      pollingPlaceId: pollingPlace.id,
      pollsState: 'polls_open',
    });

    render(<App apiClient={apiMock.mockApiClient} />);
    // Start on Insert Card screen
    await screen.findByText(insertCardScreenText);

    // Disconnect Accessible Controller
    act(() => {
      apiMock.setPatInputConnected(false);
    });
    await advanceTimersAndPromises(
      INTERNAL_HARDWARE_POLLING_INTERVAL_MS / 1000
    );
    await vi.waitFor(() => {
      screen.getByRole('heading', { name: /Internal Connection Problem/i });
      screen.getByText(/PAT input is disconnected\./i);
    });

    // Reconnect Accessible Controller
    act(() => {
      apiMock.setPatInputConnected(true);
    });
    await advanceTimersAndPromises(
      INTERNAL_HARDWARE_POLLING_INTERVAL_MS / 1000
    );
    await vi.waitFor(() => {
      screen.getByText(insertCardScreenText);
    });
  });

  test('Displays error screen if Card Reader connection is lost', async () => {
    apiMock.expectGetMachineConfig();
    apiMock.expectGetElectionRecord(electionGeneralDefinition);
    apiMock.expectGetElectionState({
      pollingPlaceId: pollingPlace.id,
      pollsState: 'polls_open',
    });

    render(<App apiClient={apiMock.mockApiClient} />);

    // Start on Insert Card screen
    await screen.findByText(insertCardScreenText);

    // Disconnect Card Reader
    apiMock.setAuthStatusLoggedOut('no_card_reader');
    await advanceTimersAndPromises();
    await screen.findByText('Card Reader Not Detected');

    // Reconnect Card Reader
    apiMock.setAuthStatusLoggedOut();
    await advanceTimersAndPromises();
    await screen.findByText(insertCardScreenText);
  });

  test('blocks voting when the printer reports a state that prevents printing', async () => {
    apiMock.expectGetMachineConfig();
    apiMock.expectGetElectionRecord(electionGeneralDefinition);
    apiMock.expectGetElectionState({
      pollingPlaceId: pollingPlace.id,
      pollsState: 'polls_open',
    });

    render(<App apiClient={apiMock.mockApiClient} />);
    await screen.findByText(insertCardScreenText);

    act(() => {
      apiMock.setPrinterStatus({
        richStatus: {
          state: 'idle',
          stateReasons: ['media-empty-error'],
          markerInfos: [],
        },
      });
    });
    await screen.findByRole('heading', { name: 'Printer Needs Attention' });
    screen.getByText(
      'The printer does not detect any paper. Either the paper tray is open or the printer is out of paper.'
    );

    act(() => {
      apiMock.setPrinterStatus();
    });
    await screen.findByText(insertCardScreenText);
  });

  test('does not block voting for a printer state that only warns', async () => {
    apiMock.expectGetMachineConfig();
    apiMock.expectGetElectionRecord(electionGeneralDefinition);
    apiMock.expectGetElectionState({
      pollingPlaceId: pollingPlace.id,
      pollsState: 'polls_open',
    });

    render(<App apiClient={apiMock.mockApiClient} />);
    await screen.findByText(insertCardScreenText);

    act(() => {
      apiMock.setPrinterStatus({
        richStatus: {
          state: 'idle',
          stateReasons: ['toner-low-warning', 'media-low-warning'],
          markerInfos: [],
        },
      });
    });
    await screen.findByText(lowTonerMessage);
    screen.getByText(insertCardScreenText);
  });

  test('shows a low toner message from the toner level without blocking voting', async () => {
    apiMock.expectGetMachineConfig();
    apiMock.expectGetElectionRecord(electionGeneralDefinition);
    apiMock.expectGetElectionState({
      pollingPlaceId: pollingPlace.id,
      pollsState: 'polls_open',
    });

    render(<App apiClient={apiMock.mockApiClient} />);
    await screen.findByText(insertCardScreenText);
    expect(screen.queryByText(lowTonerMessage)).not.toBeInTheDocument();

    act(() => {
      apiMock.setPrinterStatus({
        richStatus: {
          state: 'idle',
          stateReasons: [],
          markerInfos: [
            {
              name: 'black cartridge',
              color: '#000000',
              type: 'toner-cartridge',
              lowLevel: 2,
              highLevel: 100,
              level: 4,
            },
          ],
        },
      });
    });
    await screen.findByText(lowTonerMessage);
    screen.getByText(insertCardScreenText);
  });

  test('blocks a poll worker', async () => {
    apiMock.expectGetMachineConfig();
    apiMock.expectGetElectionRecord(electionGeneralDefinition);
    apiMock.expectGetElectionState({
      pollingPlaceId: pollingPlace.id,
      pollsState: 'polls_open',
    });

    render(<App apiClient={apiMock.mockApiClient} />);
    await screen.findByText(insertCardScreenText);

    act(() => {
      apiMock.setPrinterStatus({
        richStatus: {
          state: 'stopped',
          stateReasons: ['cover-open-error'],
          markerInfos: [],
        },
      });
    });
    await screen.findByRole('heading', { name: 'Printer Needs Attention' });

    apiMock.setAuthStatusPollWorkerLoggedIn(electionGeneralDefinition);
    await advanceTimersAndPromises();
    screen.getByRole('heading', { name: 'Printer Needs Attention' });
    screen.getByText("The printer's cover is open. Close the printer's cover.");

    act(() => {
      apiMock.setPrinterStatus();
    });
    await vi.waitFor(() => {
      expect(
        screen.queryByRole('heading', { name: 'Printer Needs Attention' })
      ).toBeNull();
    });
  });

  test('Admin screen trumps "No Printer Detected" error', async () => {
    apiMock.expectGetMachineConfig();
    apiMock.expectGetElectionRecord(electionGeneralDefinition);
    apiMock.expectGetElectionState({
      pollingPlaceId: pollingPlace.id,
      pollsState: 'polls_open',
    });

    render(<App apiClient={apiMock.mockApiClient} />);

    await screen.findByText('Insert Card');

    // Expect USB port status query when SetupPrinterPage renders
    apiMock.expectGetUsbPortStatus();
    // Alarm and USB auto-disable may or may not be called depending on audio settings in test context
    apiMock.mockApiClient.playSound
      .expectOptionalRepeatedCallsWith({ name: 'alarm' })
      .resolves();
    apiMock.mockApiClient.toggleUsbPorts
      .expectOptionalRepeatedCallsWith({ action: 'disable' })
      .resolves();

    // Disconnect Printer
    act(() => {
      apiMock.setPrinterStatus({ connected: false });
    });
    await advanceTimersAndPromises();
    // When polls are open but no cardless voter session is active, non-voter-facing message
    await screen.findByRole('heading', { name: NO_PRINTER_DETECTED_TEXT });
    await screen.findByText('Please ask a poll worker for help.');

    // Insert election manager card
    apiMock.setAuthStatusElectionManagerLoggedIn(electionGeneralDefinition);

    // expect to see election manager screen
    await screen.findByRole('heading', { name: 'Election Manager Menu' });
  });

  test('Does not show "No Printer Detected" when polls are closed final', async () => {
    apiMock.expectGetMachineConfig();
    apiMock.expectGetElectionRecord(electionGeneralDefinition);
    apiMock.expectGetElectionState({
      pollingPlaceId: pollingPlace.id,
      pollsState: 'polls_closed_final',
    });
    apiMock.setPrinterStatus({ connected: false });

    render(<App apiClient={apiMock.mockApiClient} />);

    await screen.findByRole('heading', { name: 'Polls Closed' });
    expect(
      screen.queryByRole('heading', { name: NO_PRINTER_DETECTED_TEXT })
    ).toBeNull();
  });

  test('Displays internal connection problem when Accessible Controller connection is lost', async () => {
    apiMock.expectGetMachineConfig();
    apiMock.expectGetElectionRecord(electionGeneralDefinition);
    apiMock.expectGetElectionState({
      pollingPlaceId: pollingPlace.id,
      pollsState: 'polls_open',
    });

    render(<App apiClient={apiMock.mockApiClient} />);

    // Start on Insert Card screen
    await screen.findByText(insertCardScreenText);

    // Disconnect Accessible Controller
    act(() => {
      apiMock.setAccessibleControllerConnected(false);
    });
    await advanceTimersAndPromises(
      INTERNAL_HARDWARE_POLLING_INTERVAL_MS / 1000
    );

    // Should see Internal Connection Problem screen with accessible controller message
    await vi.waitFor(() => {
      screen.getByRole('heading', { name: /Internal Connection Problem/i });
      screen.getByText(/Accessible controller is disconnected\./i);
    });

    // Reconnect Accessible Controller
    act(() => {
      apiMock.setAccessibleControllerConnected(true);
    });
    await advanceTimersAndPromises(
      INTERNAL_HARDWARE_POLLING_INTERVAL_MS / 1000
    );
    await screen.findByText(insertCardScreenText);
  });
});
