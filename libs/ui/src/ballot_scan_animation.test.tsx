import { expect, test } from 'vitest';
import { render } from '../test/react_testing_library.tsx';

import { BallotScanAnimation } from './ballot_scan_animation.tsx';

test('renders a ballot sheet with filled and empty bubbles', () => {
  const { container } = render(<BallotScanAnimation />);
  expect(container.firstChild).toMatchSnapshot();
});
