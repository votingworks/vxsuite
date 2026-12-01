import type { Meta, StoryFn } from '@storybook/react-vite' with {
  'resolution-mode': 'import',
};

import { styled } from './styled.ts';
import { QrCode, type QrCodeProps } from './qrcode.tsx';

const initialProps: QrCodeProps = {
  value: 'https://youtu.be/dQw4w9WgXcQ',
};

const QrCodeContainer = styled.div`
  max-width: 75%;
`;

const meta: Meta<typeof QrCode> = {
  title: 'libs-ui/QrCode',
  component: QrCode,
  args: initialProps,
  decorators: [
    (StoryComponent: StoryFn): JSX.Element => (
      <QrCodeContainer>
        <StoryComponent />
      </QrCodeContainer>
    ),
  ],
};

export default meta;

export { QrCode };
