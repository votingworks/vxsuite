import type React from 'react';
import { expect, test } from 'vitest';
import { Route, Router } from 'react-router-dom';
import { userEvent } from '@testing-library/user-event';
import { createMemoryHistory } from 'history';

import { sleep } from '@votingworks/basics';
import type { StateFeaturesConfig } from '@votingworks/election-definition-backend';

import { act, render, screen } from '../../test/react_testing_library.ts';
import { AudioLinkButton } from './audio_link_button.tsx';
import { createMockApiClient, provideApi } from '../../test/api_helpers.tsx';

const electionId = 'election-1';

test('navigates to given href', async () => {
  const { history } = renderInContext(
    { AUDIO_ENABLED: true },
    <AudioLinkButton
      aria-label="Preview or Edit Audio"
      to="/audio/edit"
      tooltip="Preview/Edit Audio"
    />
  );

  await userEvent.click(await screen.findButton('Preview or Edit Audio'));
  expect(history.location.pathname).toEqual('/audio/edit');
});

test('shows tooltip on hover', async () => {
  renderInContext(
    { AUDIO_ENABLED: true },
    <AudioLinkButton
      aria-label="Preview or Edit Audio"
      to="/audio/edit"
      tooltip="Preview/Edit Audio"
    />
  );

  await userEvent.hover(await screen.findButton('Preview or Edit Audio'));
  screen.getByText('Preview/Edit Audio');
});

test('is omitted when audio proofing feature is turned off', async () => {
  renderInContext(
    { AUDIO_ENABLED: false },
    <AudioLinkButton
      aria-label="Preview or Edit Audio"
      to="/audio/edit"
      tooltip="Preview/Edit Audio"
    />
  );

  await act(() => sleep(0));
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

function renderInContext(features: StateFeaturesConfig, ui: React.ReactNode) {
  const history = createMemoryHistory({
    initialEntries: [`/elections/${electionId}`],
  });

  const mockApi = createMockApiClient();
  mockApi.getStateFeatures.expectCallWith({ electionId }).resolves(features);

  const result = render(
    provideApi(
      mockApi,
      <Router history={history}>
        <Route path="/elections/:electionId">{ui}</Route>
        <Route path="/" />
      </Router>
    )
  );

  mockApi.assertComplete();

  return { history, result };
}
