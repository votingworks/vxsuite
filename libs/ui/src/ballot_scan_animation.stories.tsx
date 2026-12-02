import type { Meta } from '@storybook/react-vite' with {
  'resolution-mode': 'import',
};

import { BallotScanAnimation } from './ballot_scan_animation.tsx';

const meta: Meta<typeof BallotScanAnimation> = {
  title: 'libs-ui/Images',
  component: BallotScanAnimation,
};

export default meta;

export { BallotScanAnimation };
