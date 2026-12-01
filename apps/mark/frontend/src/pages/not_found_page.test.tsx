import { expect, test, vi } from 'vitest';
import { Route } from 'react-router-dom';
import { userEvent } from '@testing-library/user-event';
import { hasTextAcrossElements } from '@votingworks/test-utils';
import { screen } from '../../test/react_testing_library.tsx';

import { render } from '../../test/test_utils.tsx';

import { NotFoundPage } from './not_found_page.tsx';

test('renders NotFoundPage', async () => {
  const resetBallot = vi.fn();
  render(<Route path="/" component={NotFoundPage} />, {
    resetBallot,
    route: '/foobar-not-found-path',
  });
  screen.getByRole('heading', { name: 'Page Not Found.' });
  screen.getByText(
    hasTextAcrossElements('No page exists at /foobar-not-found-path.')
  );
  await userEvent.click(screen.getByText('Start Over'));
  expect(resetBallot).toHaveBeenCalled();
});
