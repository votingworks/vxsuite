import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMemoryHistory } from 'history';
import { Router } from 'react-router-dom';
import {
  createApiMock,
  type ApiMock,
} from '../../test/helpers/mock_api_client.tsx';
import { render, screen } from '../../test/react_testing_library.tsx';
import { PaperReloadedPage } from './paper_reloaded_page.tsx';
import { RemoveJammedSheetScreen } from './remove_jammed_sheet_screen.tsx';

vi.mock(import('./remove_jammed_sheet_screen.tsx'));

let apiMock: ApiMock;
beforeEach(() => {
  apiMock = createApiMock();
});

afterEach(() => {
  apiMock.mockApiClient.assertComplete();
});

beforeEach(() => {
  vi.mocked(RemoveJammedSheetScreen).mockImplementation(() => (
    <div>mockRemoveJammedSheetScreen</div>
  ));
});

test('redirects to /ready-to-review if session already in progress', () => {
  const mockHistory = createMemoryHistory({ initialEntries: ['/contest/0'] });

  render(
    <Router history={mockHistory}>
      <PaperReloadedPage votesSelected />
    </Router>
  );

  screen.getByText('Remove Poll Worker Card');
  expect(mockHistory.location.pathname).toEqual('/ready-to-review');
});

test("no URL change if voting session hasn't started", () => {
  const mockHistory = createMemoryHistory({ initialEntries: ['/contest/0'] });

  render(
    <Router history={mockHistory}>
      <PaperReloadedPage votesSelected={false} />
    </Router>
  );

  screen.getByText('Remove Poll Worker Card');
  expect(mockHistory.location.pathname).toEqual('/');
});
