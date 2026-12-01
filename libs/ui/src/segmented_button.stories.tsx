import React from 'react';
import type { Meta } from '@storybook/react-vite' with {
  'resolution-mode': 'import',
};

import {
  SegmentedButton as Component,
  type SegmentedButtonOptionId,
  type SegmentedButtonProps,
} from './segmented_button.tsx';

const initialProps: SegmentedButtonProps<string> = {
  label: 'Ballot Mode:',
  onChange: () => undefined,
  options: [
    {
      id: 'official',
      label: 'Official',
      'aria-label': 'Enable official ballot mode',
    },
    {
      id: 'test',
      label: 'Test',
    },
    {
      id: 'sample',
      label: 'Sample',
    },
  ],
};

const meta: Meta<SegmentedButtonProps<string>> = {
  title: 'libs-ui/SegmentedButton',
  component: Component,
  args: initialProps,
  argTypes: {
    onChange: {},
  },
};

export default meta;

export function SegmentedButton(
  props: SegmentedButtonProps<string>
): JSX.Element {
  const [selectedOptionId, setSelectedOptionId] =
    React.useState<SegmentedButtonOptionId>('test');

  return (
    <Component
      {...props}
      onChange={setSelectedOptionId}
      selectedOptionId={selectedOptionId}
    />
  );
}
