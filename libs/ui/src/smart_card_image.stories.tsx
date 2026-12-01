import type { Meta } from '@storybook/react-vite' with {
  'resolution-mode': 'import',
};
import {
  type SmartCardImageProps,
  InsertCardImage,
  RemoveCardImage,
  RotateCardImage,
} from './smart_card_images.tsx';

function SmartCardImages(props: SmartCardImageProps): JSX.Element {
  return (
    <div>
      <InsertCardImage {...props} />
      <br />
      <RemoveCardImage {...props} />
      <br />
      <RotateCardImage {...props} />
    </div>
  );
}

const meta: Meta<typeof SmartCardImages> = {
  title: 'libs-ui/Images',
  component: SmartCardImages,
  args: {
    cardInsertionDirection: undefined,
  },
  argTypes: {
    cardInsertionDirection: {
      control: { type: 'radio' },
      options: ['up', 'down', 'left', 'right'],
    },
  },
};

export default meta;

export { SmartCardImages };
