import { test } from 'vitest';
import { render, screen } from '../../test/react_testing_library.tsx';
import { PrintPage } from './print_page.tsx';

test('renders the printing message', () => {
  render(<PrintPage />);
  screen.getByText('Printing Your Ballot...');
});
