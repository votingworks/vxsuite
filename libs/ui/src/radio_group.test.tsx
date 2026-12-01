import { expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { render, screen, within } from '../test/react_testing_library.tsx';
import { RadioGroup } from './index.ts';
import { makeTheme } from './themes/make_theme.ts';

test('renders all provided options', async () => {
  const onChange = vi.fn();

  render(
    <RadioGroup
      label="Pick a card:"
      onChange={onChange}
      options={[
        { value: 'hearts-4', label: 'Four of Hearts' },
        { value: 'clubs-6', label: 'Six of Clubs' },
        { value: 'diamonds-jack', label: 'Jack of Diamonds' },
        { value: 'spades-2', label: 'Two of Spades' },
      ]}
      value="diamonds-jack"
    />
  );

  screen.getByText('Pick a card:');

  const groupElement = screen.getByRole('radiogroup', { name: 'Pick a card:' });

  const withinGroup = within(groupElement);
  withinGroup.getByRole('radio', { name: 'Four of Hearts', checked: false });
  withinGroup.getByRole('radio', { name: 'Six of Clubs', checked: false });
  withinGroup.getByRole('radio', { name: 'Jack of Diamonds', checked: true });
  withinGroup.getByRole('radio', { name: 'Two of Spades', checked: false });

  await userEvent.click(
    withinGroup.getByRole('radio', { name: 'Four of Hearts' })
  );
  expect(onChange).toBeCalledWith('hearts-4');
});

test('disabled', async () => {
  const onChange = vi.fn();

  render(
    <RadioGroup
      label="Pick a card:"
      onChange={onChange}
      options={[
        { value: 'hearts-4', label: 'Four of Hearts' },
        { value: 'clubs-6', label: 'Six of Clubs' },
      ]}
      disabled
      value="hearts-4"
    />
  );

  const disabledOption = screen.getByRole('radio', { name: 'Six of Clubs' });
  await userEvent.click(disabledOption);

  expect(onChange).not.toHaveBeenCalled();
});

test('label is not visible if `hideLabel == true`', () => {
  const onChange = vi.fn();

  render(
    <RadioGroup
      hideLabel
      label="Pick a card:"
      onChange={onChange}
      options={[
        { value: 'hearts-4', label: 'Four of Hearts' },
        { value: 'clubs-6', label: 'Six of Clubs' },
      ]}
      value="hearts-4"
    />
  );

  expect(screen.queryByText('Pick a card:')).not.toBeInTheDocument();

  // Verify the radiogroup role is still labelled appropriately.
  screen.getByRole('radiogroup', { name: 'Pick a card:' });
});

// For coverage of styles
test('desktop, inverse', () => {
  const theme = makeTheme({ colorMode: 'desktop', sizeMode: 'desktop' });
  render(
    <RadioGroup
      label="Pick a card:"
      onChange={vi.fn()}
      options={[
        { value: 'hearts-4', label: 'Four of Hearts' },
        { value: 'clubs-6', label: 'Six of Clubs' },
        { value: 'diamonds-jack', label: 'Jack of Diamonds' },
        { value: 'spades-2', label: 'Two of Spades' },
      ]}
      value="diamonds-jack"
      inverse
    />,
    { vxTheme: theme }
  );

  const option = screen.getByRole('radio', {
    name: 'Four of Hearts',
  }).nextSibling; // Select the button that has the styling
  expect(option).toHaveStyle(`color: ${theme.colors.onInverse}`);
  expect(option).toHaveStyle(
    `border-width: ${theme.sizes.bordersRem.thin * 16}px`
  );
});

test('forwards className for styled-components support', () => {
  render(
    <RadioGroup
      className="custom-class"
      label="Pick a card:"
      onChange={vi.fn()}
      options={[{ value: 'hearts-4', label: 'Four of Hearts' }]}
      value="hearts-4"
    />
  );

  expect(screen.getByRole('radiogroup', { name: 'Pick a card:' })).toHaveClass(
    'custom-class'
  );
});

test('works with accessible controller interaction pattern', async () => {
  const onChange = vi.fn();

  render(
    <RadioGroup
      label="Pick a card:"
      onChange={onChange}
      options={[
        { value: 'hearts-4', label: 'Four of Hearts' },
        { value: 'diamonds-jack', label: 'Jack of Diamonds' },
      ]}
      value="diamonds-jack"
    />,
    { vxTheme: { screenType: 'elo15' } }
  );

  expect(
    screen.queryByRole('radio', { hidden: false })
  ).not.toBeInTheDocument();
  expect(screen.getAllByRole('radio', { hidden: true })).toHaveLength(2);

  screen.getButton('Jack of Diamonds');
  await userEvent.click(screen.getButton('Four of Hearts'));
  expect(onChange).toBeCalledWith('hearts-4');
});

test('does not fire onChange when re-selecting current option (native radio input)', async () => {
  const onChange = vi.fn();

  render(
    <RadioGroup
      label="Pick a card:"
      onChange={onChange}
      options={[
        { value: 'hearts-4', label: 'Four of Hearts' },
        { value: 'diamonds-jack', label: 'Jack of Diamonds' },
      ]}
      value="diamonds-jack"
    />
  );

  await userEvent.click(
    screen.getByRole('radio', { name: 'Jack of Diamonds', checked: true })
  );
  expect(onChange).not.toHaveBeenCalled();
});

test('does not fire onChange when re-selecting current option (touchscreen)', async () => {
  const onChange = vi.fn();

  render(
    <RadioGroup
      label="Pick a card:"
      onChange={onChange}
      options={[
        { value: 'hearts-4', label: 'Four of Hearts' },
        { value: 'diamonds-jack', label: 'Jack of Diamonds' },
      ]}
      value="diamonds-jack"
    />,
    { vxTheme: { screenType: 'elo15' } }
  );

  await userEvent.click(screen.getButton('Jack of Diamonds'));
  expect(onChange).not.toHaveBeenCalled();
});
