import { expect, test } from 'vitest';
import { render } from '../test/react_testing_library.tsx';

import { QrCode } from './qrcode.tsx';

test('renders QRCode', () => {
  const { container } = render(<QrCode value="VX.21.5" />);
  expect(container.firstChild).toMatchSnapshot();
});
