import { App } from '../../src/app.tsx';
import { createQueryClient } from '../../src/api.ts';
import { renderRootElement } from '../render_in_app_context.tsx';
import type { ApiMock } from './mock_api_client.ts';

// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export function buildApp(apiMock: ApiMock) {
  const queryClient = createQueryClient();
  function renderApp() {
    return renderRootElement(
      App({
        apiClient: apiMock.apiClient,
        electionDefinitionApiClient: apiMock.electionDefinitionApiClient,
        queryClient,
      }),
      { apiMock, queryClient }
    );
  }
  return { apiMock, renderApp };
}
