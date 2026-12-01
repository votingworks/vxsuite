import { test } from 'vitest';
import { render, screen } from '../../test/react_testing_library.tsx';
import { ContinueToReviewPage } from './continue_to_review_page.tsx';

test('renders', () => {
  render(<ContinueToReviewPage />);
  screen.getByText('Ready to Review');
});
