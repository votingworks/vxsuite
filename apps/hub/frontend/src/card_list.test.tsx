import { expect, test, vi } from 'vitest';
import { createPortal } from 'react-dom';
import { userEvent } from '@testing-library/user-event';
import { assertDefined } from '@votingworks/basics';
import { fireEvent, render, screen } from '../test/react_testing_library.ts';
import { CardList, CardListItem } from './card_list.tsx';

function renderCardListItem() {
  const onPress = vi.fn();
  render(
    <CardList>
      <CardListItem
        onPress={onPress}
        leadingSlot={<div>leading</div>}
        contentSlot={<div>content</div>}
        trailingSlot={<button type="button">action</button>}
      />
    </CardList>
  );
  return onPress;
}

function getItem(): HTMLElement {
  return assertDefined(
    screen.getByText('content').closest<HTMLElement>('[role="button"]')
  );
}

test('renders all three slots', () => {
  renderCardListItem();
  screen.getByText('leading');
  screen.getByText('content');
  screen.getButton('action');
});

test('pressed on click', async () => {
  const onPress = renderCardListItem();
  await userEvent.click(screen.getByText('content'));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('not pressed on clicks in children rendered in portals', async () => {
  const onPress = vi.fn();
  render(
    <CardList>
      <CardListItem
        onPress={onPress}
        contentSlot={createPortal(
          <button type="button">portal action</button>,
          document.body
        )}
      />
    </CardList>
  );
  await userEvent.click(screen.getButton('portal action'));
  expect(onPress).not.toHaveBeenCalled();
});

test('pressed with Enter or Space, but not other keys', async () => {
  const onPress = renderCardListItem();
  getItem().focus();

  await userEvent.keyboard('{Enter}');
  expect(onPress).toHaveBeenCalledTimes(1);

  await userEvent.keyboard(' ');
  expect(onPress).toHaveBeenCalledTimes(2);

  await userEvent.keyboard('a');
  expect(onPress).toHaveBeenCalledTimes(2);
});

test('not pressed on key presses bubbling up from children', () => {
  const onPress = renderCardListItem();
  fireEvent.keyDown(screen.getButton('action'), { key: 'Enter' });
  expect(onPress).not.toHaveBeenCalled();
});
