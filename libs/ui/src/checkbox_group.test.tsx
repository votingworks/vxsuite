import { expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { CheckboxGroup } from './checkbox_group.tsx';
import { render, screen, within } from '../test/react_testing_library.tsx';
import { Icons } from './icons.tsx';

test('renders a message when there are no options', () => {
  render(
    <CheckboxGroup
      label="Pick cards:"
      noOptionsMessage="No options available."
      onChange={() => {}}
      options={[]}
      value={[]}
    />
  );

  screen.getByText('No options available.');
});

test('renders and selects/unselects options', async () => {
  const onChange = vi.fn();

  render(
    <CheckboxGroup
      label="Pick cards:"
      onChange={onChange}
      options={[
        { value: 'hearts-4', label: 'Four of Hearts' },
        { value: 'clubs-6', label: 'Six of Clubs' },
        { value: 'diamonds-jack', label: 'Jack of Diamonds' },
        { value: 'spades-2', label: 'Two of Spades' },
      ]}
      value={['diamonds-jack', 'clubs-6']}
    />
  );

  screen.getByText('Pick cards:');

  const groupElement = screen.getByRole('group', { name: 'Pick cards:' });

  const withinGroup = within(groupElement);
  withinGroup.getByRole('checkbox', { name: 'Four of Hearts', checked: false });
  withinGroup.getByRole('checkbox', { name: 'Six of Clubs', checked: true });
  withinGroup.getByRole('checkbox', {
    name: 'Jack of Diamonds',
    checked: true,
  });
  withinGroup.getByRole('checkbox', { name: 'Two of Spades', checked: false });

  await userEvent.click(
    withinGroup.getByRole('checkbox', { name: 'Four of Hearts' })
  );
  expect(onChange).toHaveBeenLastCalledWith([
    'diamonds-jack',
    'clubs-6',
    'hearts-4',
  ]);

  await userEvent.click(
    withinGroup.getByRole('checkbox', { name: 'Six of Clubs' })
  );
  expect(onChange).toHaveBeenLastCalledWith(['diamonds-jack']);
});

test('disabled', async () => {
  const onChange = vi.fn();

  render(
    <CheckboxGroup
      label="Pick cards:"
      onChange={onChange}
      options={[
        { value: 'hearts-4', label: 'Four of Hearts' },
        { value: 'clubs-6', label: 'Six of Clubs' },
      ]}
      value={['hearts-4']}
      disabled
    />
  );

  const option = screen.getByRole('checkbox', { name: 'Six of Clubs' });
  await userEvent.click(option);

  expect(onChange).not.toHaveBeenCalled();
});

test('label is not visible if `hideLabel == true`', () => {
  const onChange = vi.fn();

  render(
    <CheckboxGroup
      hideLabel
      label="Pick cards:"
      onChange={onChange}
      options={[
        { value: 'hearts-4', label: 'Four of Hearts' },
        { value: 'clubs-6', label: 'Six of Clubs' },
      ]}
      value={['hearts-4']}
    />
  );

  expect(screen.queryByText('Pick cards:')).not.toBeInTheDocument();

  // Verify the container is still labelled appropriately.
  screen.getByRole('group', { name: 'Pick cards:' });
});

test('allows constraining the value type based on options', () => {
  <CheckboxGroup
    label="Sizes"
    options={[
      { value: 'full', label: 'Full' },
      { value: '800x600', label: '800x600' },
    ]}
    onChange={vi.fn()}
    // @ts-expect-error "bad" is not in the list of options
    value={['full', 'bad']}
  />;
});

test('wrap prop is not forwarded to the DOM element', () => {
  const { container } = render(
    <CheckboxGroup
      label="Pick cards:"
      onChange={vi.fn()}
      options={[
        { value: 'hearts-4', label: 'Four of Hearts' },
        { value: 'clubs-6', label: 'Six of Clubs' },
      ]}
      value={[]}
      wrap
    />
  );

  // Verify that `wrap` is consumed by the styled-component and not
  // forwarded to the DOM, which would produce a React warning.
  const optionsContainer = container.querySelector('fieldset > div');
  expect(optionsContainer).not.toHaveAttribute('wrap');
});

test('allows a label with arbitrary content', () => {
  render(
    <CheckboxGroup
      label={
        <span>
          <Icons.Image /> Sizes
        </span>
      }
      aria-label="Sizes"
      onChange={vi.fn()}
      options={[
        { value: 'full', label: 'Full' },
        { value: '800x600', label: '800x600' },
      ]}
      value={[]}
    />
  );

  expect(screen.queryByText('Sizes')).toBeInTheDocument();
});
