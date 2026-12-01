import type { Meta } from '@storybook/react-vite' with {
  'resolution-mode': 'import',
};

import { InsertBallotImage } from './insert_ballot_image.tsx';

const meta: Meta<typeof InsertBallotImage> = {
  title: 'libs-ui/Images',
  component: InsertBallotImage,
};

export default meta;

export { InsertBallotImage };
