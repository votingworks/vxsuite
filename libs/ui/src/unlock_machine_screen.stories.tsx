import type { Meta, StoryObj } from '@storybook/react-vite' with {
  'resolution-mode': 'import',
};
import type React from 'react';

import { DateWithoutTime } from '@votingworks/basics';
import {
  SECURITY_PIN_LENGTH,
  UnlockMachineScreen as UnlockMachineScreenComponent,
} from './unlock_machine_screen.tsx';
import { PinLength } from './utils/pin_length.ts';

type PropsAndCustomArgs = React.ComponentProps<
  typeof UnlockMachineScreenComponent
> & {
  minPinLength: number;
  maxPinLength: number;
};

const initialProps: PropsAndCustomArgs = {
  auth: {
    user: {
      role: 'election_manager',
      electionKey: {
        id: 'election-id',
        date: new DateWithoutTime('2024-07-10'),
      },
      jurisdiction: 'jxn',
      programmingMachineType: 'admin',
    },
    status: 'checking_pin',
  },
  checkPin: async () => {},
  minPinLength: SECURITY_PIN_LENGTH.min,
  maxPinLength: SECURITY_PIN_LENGTH.max,
};

export const UnlockMachineScreen: StoryObj<PropsAndCustomArgs> = {
  render: ({ minPinLength, maxPinLength, ...rest }) => (
    <UnlockMachineScreenComponent
      {...rest}
      pinLength={PinLength.range(minPinLength, maxPinLength)}
    />
  ),
};

const meta: Meta<PropsAndCustomArgs> = {
  title: 'libs-ui/UnlockMachineScreen',
  component: UnlockMachineScreenComponent,
  args: initialProps,
  argTypes: {
    minPinLength: {
      control: {
        type: 'range',
        min: 1,
        max: 10,
        step: 1,
      },
    },
    maxPinLength: {
      control: {
        type: 'range',
        min: 1,
        max: 10,
        step: 1,
      },
    },
    pinLength: {
      if: { global: 'showPinLength', exists: true },
    },
  },
};

export default meta;
