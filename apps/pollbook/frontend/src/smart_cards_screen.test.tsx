import { test, beforeEach, afterEach, vi } from 'vitest';
import { readElectionGeneralDefinition } from '@votingworks/fixtures';
import { screen } from '../test/react_testing_library.tsx';
import { type ApiMock, createApiMock } from '../test/mock_api_client.tsx';
import { renderInAppContext } from '../test/render_in_app_context.tsx';
import { SmartCardsScreen } from './smart_cards_screen.tsx';

let apiMock: ApiMock;
const electionGeneral = readElectionGeneralDefinition();

let unmount: () => void;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
  apiMock = createApiMock();
  apiMock.setElection(electionGeneral);
  apiMock.authenticateAsSystemAdministrator();
  apiMock.expectGetDeviceStatuses();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
  unmount();
});

// Component is fully tested in libs/ui/src/smart_cards_screen.tsx
test('basic render', async () => {
  const renderResult = renderInAppContext(<SmartCardsScreen />, {
    apiMock,
  });
  unmount = renderResult.unmount;

  await screen.findByRole('heading', { name: 'Smart Cards' });
  await screen.findByRole('heading', { name: 'Program New Card' });
});
