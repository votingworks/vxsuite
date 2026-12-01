import { afterEach, beforeEach, test, vi } from 'vitest';
import React from 'react';
import { mockBaseLogger } from '@votingworks/logging';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import { mockUsbDriveStatus } from '@votingworks/ui';
import {
  type ApiMock,
  createApiMock,
} from '../test/helpers/mock_api_client.tsx';
import { render, screen } from '../test/react_testing_library.tsx';
import { App } from './app.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

test('renders an error if election package config endpoint returns an error', async () => {
  apiMock.expectGetMachineConfig({
    screenOrientation: 'portrait',
  });
  apiMock.expectGetSystemSettings();
  apiMock.expectGetElectionRecord(null);
  apiMock.expectGetElectionState();
  apiMock.setAuthStatusElectionManagerLoggedIn(readElectionGeneralDefinition());

  render(
    <App
      logger={mockBaseLogger({ fn: vi.fn })}
      apiClient={apiMock.mockApiClient}
    />
  );

  apiMock.expectConfigureElectionPackageFromUsbError({
    type: 'election_key_mismatch',
  });
  apiMock.expectGetSystemSettings();
  apiMock.expectGetElectionRecord(null);
  apiMock.expectGetElectionState();
  apiMock.setUsbDriveStatus(mockUsbDriveStatus('mounted'));
  await screen.findByText('Configuring VxMark from USB drive…');
  await screen.findByText(
    'The most recent configuration package found is for a different election.'
  );
});

test('configures from an already-inserted USB drive in strict mode', async () => {
  apiMock.expectGetMachineConfig({
    screenOrientation: 'portrait',
  });
  apiMock.expectGetSystemSettings();
  apiMock.expectGetElectionRecord(null);
  apiMock.expectGetElectionState();
  apiMock.setAuthStatusElectionManagerLoggedIn(readElectionGeneralDefinition());
  apiMock.setUsbDriveStatus(mockUsbDriveStatus('mounted'));
  apiMock.expectConfigureElectionPackageFromUsbError({
    type: 'election_key_mismatch',
  });
  apiMock.expectGetSystemSettings();
  apiMock.expectGetElectionRecord(null);
  apiMock.expectGetElectionState();

  render(
    <React.StrictMode>
      <App
        logger={mockBaseLogger({ fn: vi.fn })}
        apiClient={apiMock.mockApiClient}
      />
    </React.StrictMode>
  );

  await screen.findByText(
    'The most recent configuration package found is for a different election.'
  );
});
