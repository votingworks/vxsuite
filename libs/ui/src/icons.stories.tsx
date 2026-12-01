import type { Meta } from '@storybook/react-vite' with {
  'resolution-mode': 'import',
};

import { styled } from './styled.ts';
import {
  ICON_COLORS,
  type IconComponent,
  type IconProps,
  Icons,
} from './icons.tsx';
import { H1, H5, P } from './typography.tsx';

const meta: Meta<IconComponent> = {
  title: 'libs-ui/Icons',
  argTypes: {
    color: {
      control: 'select',
      options: [undefined, ...ICON_COLORS],
    },
  },
};
export default meta;

const StyledCodeBlock = styled.code`
  font-size: 0.75rem;
  white-space: pre;
`;

const sampleCode = `import {Icons} from "@votingworks/ui";

<Icons.Warning color="warning" /> You have been warned.
`;

export function icons(props: IconProps): JSX.Element {
  return (
    <div>
      <H1>Icons</H1>
      <H5 as="h2">Usage:</H5>
      <StyledCodeBlock>{sampleCode}</StyledCodeBlock>
      <br />
      <P>
        <Icons.Warning color="warning" /> You have been warned.
      </P>
      <H5 as="h2">Icon List:</H5>
      {Object.entries(Icons)
        .filter(([, Icon]) => typeof Icon === 'function')
        .map(([name, Icon]) => (
          <P key={name}>
            <Icon {...props} /> &mdash; {name}
          </P>
        ))}
    </div>
  );
}
