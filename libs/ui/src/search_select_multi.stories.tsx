import type { Meta } from '@storybook/react-vite' with {
  'resolution-mode': 'import',
};

import { useState } from 'react';
import { SearchSelect, type SearchSelectMultiProps } from './search_select.tsx';

const initialProps: SearchSelectMultiProps = {
  onChange: () => undefined,
  options: [
    { value: 'apple', label: 'Apple' },
    { value: 'banana', label: 'Banana' },
    { value: 'orange', label: 'Orange' },
    { value: 'pear', label: 'Pear' },
    { value: 'strawberry', label: 'Strawberry' },
    { value: 'watermelon', label: 'Watermelon' },
    { value: 'grape', label: 'Grape' },
    { value: 'pineapple', label: 'Pineapple' },
    { value: 'kiwi', label: 'Kiwi' },
    { value: 'mango', label: 'Mango' },
    { value: 'peach', label: 'Peach' },
    { value: 'cherry', label: 'Cherry' },
    { value: 'blueberry', label: 'Blueberry' },
  ],
  value: [],
  isMulti: true,
  isSearchable: true,
  'aria-label': 'Fruit Select',
  disabled: false,
};

const meta: Meta<SearchSelectMultiProps> = {
  title: 'libs-ui/SearchSelect',
  component: SearchSelect,
  args: initialProps,
  argTypes: {
    isMulti: {
      table: {
        disable: true,
      },
    },
  },
};

export default meta;

export function Multi(props: SearchSelectMultiProps): JSX.Element {
  const [value, setValue] = useState<string[]>([]);

  return (
    <SearchSelect<string>
      style={{ minWidth: '8rem' }}
      {...props}
      value={value}
      onChange={setValue}
    />
  );
}
