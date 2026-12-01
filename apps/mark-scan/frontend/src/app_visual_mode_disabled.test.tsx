import { afterEach, beforeEach, test } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { App } from './app.tsx';
import { render, screen } from '../test/react_testing_library.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../test/helpers/mock_api_client.tsx';

let apiMock: ApiMock;

beforeEach(() => {
  apiMock = createApiMock();
  apiMock.expectGetMachineConfig();
  apiMock.expectGetSystemSettings();
  apiMock.expectGetElectionRecord(null);
  apiMock.expectGetElectionState();
  apiMock.setPaperHandlerState('no_hardware');
  apiMock.setDiskSpaceSummary();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

test('renders overlay when audio-only mode is enabled', async () => {
  render(<App apiClient={apiMock.mockApiClient} />, {
    vxTheme: { isVisualModeDisabled: true },
  });

  await userEvent.click(screen.getByText('Exit Audio-Only Mode'));
});
