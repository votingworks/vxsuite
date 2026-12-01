import { vi } from 'vitest';
import { mockBaseLogger, type BaseLogger } from '@votingworks/logging';
import { render, type RenderResult } from '../react_testing_library.tsx';
import { App } from '../../src/app.tsx';
import type { createApiMock } from './mock_api_client.tsx';

export function buildApp(apiMock: ReturnType<typeof createApiMock>): {
  logger: BaseLogger;
  reload: () => void;
  renderApp: () => RenderResult;
} {
  const logger = mockBaseLogger({ fn: vi.fn });
  const reload = vi.fn();
  function renderApp() {
    return render(<App logger={logger} apiClient={apiMock.mockApiClient} />);
  }

  return {
    logger,
    reload,
    renderApp,
  };
}
