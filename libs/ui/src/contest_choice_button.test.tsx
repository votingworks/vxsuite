import { expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { render, screen } from '../test/react_testing_library.tsx';
import { ContestChoiceButton } from './contest_choice_button.tsx';

test('renders with default accessible name', () => {
  render(
    <ContestChoiceButton
      label="Cleopatra"
      caption="Ptolemaic"
      choice="cleo"
      onPress={vi.fn()}
    />
  );

  screen.getByRole('option', { name: 'Cleopatra Ptolemaic' });
});

test('uses optional aria-label as accessible name', () => {
  render(
    <ContestChoiceButton
      aria-label="The Queen of Kings"
      label="Cleopatra"
      choice="cleo"
      onPress={vi.fn()}
    />
  );

  screen.getByRole('option', { name: 'The Queen of Kings' });
});

test('fires press event with choice value', async () => {
  const onPress = vi.fn();

  render(
    <ContestChoiceButton label="Cleopatra" choice="cleo" onPress={onPress} />
  );

  expect(onPress).not.toBeCalled();

  await userEvent.click(screen.getByRole('option'));

  expect(onPress).toBeCalledWith('cleo');
});

test('has accessible "selected" state', async () => {
  render(
    <ContestChoiceButton
      isSelected
      label="Cleopatra"
      choice="cleo"
      onPress={vi.fn()}
    />
  );

  await userEvent.click(
    screen.getByRole('option', { name: 'Cleopatra', selected: true })
  );
});

test('a derived vote is accessibly labeled as selected', () => {
  render(
    <ContestChoiceButton
      isDerivedVote
      label="Cleopatra"
      choice="cleo"
      onPress={vi.fn()}
    />
  );
  screen.getByRole('option', { name: 'Cleopatra', selected: true });
});
