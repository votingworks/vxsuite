import React from 'react';
import type { Meta } from '@storybook/react-vite' with {
  'resolution-mode': 'import',
};

import { Select, type SelectProps } from './select.tsx';

const initialProps: SelectProps = {
  children: (
    <React.Fragment>
      <option value="all">All precincts</option>,
      <option value="west-hampshire">West Hampshire</option>,
      <option value="oldville-metro">Oldville Metro</option>,
      <option value="east-hometon">East Hometon</option>,
    </React.Fragment>
  ),
  large: true,
};

const meta: Meta<typeof Select> = {
  title: 'libs-ui/Select',
  component: Select,
  args: initialProps,
  argTypes: {
    onChange: {},
  },
};

export default meta;

export { Select };
