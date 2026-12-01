import { beforeEach, expect, test, vi } from 'vitest';

import {
  hasTextAcrossElements,
  TestLanguageCode,
} from '@votingworks/test-utils';
import { assertDefined } from '@votingworks/basics';
import { userEvent } from '@testing-library/user-event';

import {
  act,
  render,
  screen,
  waitFor,
} from '../../test/react_testing_library.tsx';
import { newTestContext as newUiStringsTestContext } from '../../test/test_context.tsx';
import { AudioOnly } from '../ui_strings/audio_only.tsx';
import { useCurrentLanguage } from '../hooks/use_current_language.ts';
import {
  ScanPanelVirtualKeyboard,
  US_ENGLISH_SCAN_PANEL_KEYMAP,
} from './scan_panel_virtual_keyboard.tsx';
import { ActionKey } from './common.ts';

vi.mock(import('../ui_strings/audio_only.tsx'), async (importActual) => ({
  ...(await importActual()),
  AudioOnly: vi.fn(),
}));

const { ENGLISH, SPANISH } = TestLanguageCode;

const firstRow = 'QWERTYUIOP';
const secondRow = `ASDFGHJKL'"`;
const thirdRow = 'ZXCVBNM,.-';
const fourthRow = 'space delete';

function getMockAudioOnlyTextPrefix(languageCode: string) {
  return `[AudioOnly] [${languageCode}]`;
}

function getExpectedUiString(keyboardKeyValue: string) {
  switch (keyboardKeyValue) {
    case "'":
      return 'apostrophe';

    default:
      return keyboardKeyValue;
  }
}

beforeEach(() => {
  vi.mocked(AudioOnly).mockImplementation((props) => {
    const { children, ...rest } = props;
    const languageCode = useCurrentLanguage();

    return (
      <span {...rest}>
        {getMockAudioOnlyTextPrefix(languageCode)} {children}
      </span>
    );
  });
});

test('fires key events', { timeout: 30_000 }, async () => {
  const { getLanguageContext, render: renderInUiStringsContext } =
    newUiStringsTestContext();

  const onKeyPress = vi.fn();
  const onBackspace = vi.fn();

  renderInUiStringsContext(
    <ScanPanelVirtualKeyboard
      onBackspace={onBackspace}
      onKeyPress={onKeyPress}
      keyDisabled={() => false}
    />
  );

  await waitFor(() => expect(getLanguageContext()).toBeDefined());

  const { setLanguage } = assertDefined(getLanguageContext());
  act(() => setLanguage(SPANISH));

  const keysSpokenInVoterLanguage = new Set([',', '.', "'", '"', '-']);

  // Ignore last row of keys (delete, space) because they don't fit this pattern
  for (const row of US_ENGLISH_SCAN_PANEL_KEYMAP.rows.slice(0, -1)) {
    const rowSearchValue = row
      .map((panel) => panel.keys.map((keySpec) => keySpec.value).join(''))
      .join('');
    for (const panel of row) {
      const panelSearchValue = panel.keys
        .map((keySpec) => keySpec.value)
        .join('');
      for (const key of panel.keys) {
        // Click the relevant row. After each keypress focus will reset and
        // rows, not individual keys, will be clickable again.
        await userEvent.click(
          screen.getByText(
            hasTextAcrossElements(new RegExp(`^${rowSearchValue}`))
          )
        );
        // Click the relevant scan panel
        await userEvent.click(
          screen.getByText(
            hasTextAcrossElements(new RegExp(`^${panelSearchValue}`))
          )
        );

        const expectedLanguageCode = keysSpokenInVoterLanguage.has(key.value)
          ? SPANISH
          : ENGLISH;

        const expectedButtonContent = `${key.value}${getMockAudioOnlyTextPrefix(
          expectedLanguageCode
        )} ${getExpectedUiString(key.value)}`;

        // Using `getByText` here instead of `getButton`, since the latter is
        // significantly slower, especially with this many iterations.
        // The "custom keymap" test below verifies that the keys are rendered as
        // accessible buttons.
        await userEvent.click(
          screen.getByText(hasTextAcrossElements(expectedButtonContent))
        );
        expect(onKeyPress).lastCalledWith(key.value);
      }
    }
  }

  async function clickLastRowAndScanPanel() {
    // The last row has only one scan panel, so we click the "same" button twice
    // Click row
    await userEvent.click(screen.getButton(/^space delete/));
    // Click scan panel
    await userEvent.click(screen.getButton(/^space delete/));
  }

  await clickLastRowAndScanPanel();
  const spaceBar = screen.getButton(
    `space${getMockAudioOnlyTextPrefix(SPANISH)} space`
  );
  await userEvent.click(spaceBar);
  expect(onKeyPress).lastCalledWith(' ');

  await clickLastRowAndScanPanel();
  expect(onBackspace).not.toHaveBeenCalled();

  await userEvent.click(
    screen.getButton(`delete ${getMockAudioOnlyTextPrefix(SPANISH)} delete`)
  );
  expect(onBackspace).toHaveBeenCalled();
});

test('supports tab and enter keypresses to navigate the keyboard', async () => {
  const onKeyPress = vi.fn();
  const onBackspace = vi.fn();

  render(
    <ScanPanelVirtualKeyboard
      onBackspace={onBackspace}
      onKeyPress={onKeyPress}
      keyDisabled={() => false}
    />
  );

  const firstRowElement = screen.getByText(
    hasTextAcrossElements(new RegExp(`^${firstRow}`))
  );
  expect(firstRowElement).toHaveFocus();
  await userEvent.tab();
  expect(
    screen.getByText(hasTextAcrossElements(new RegExp(`^${secondRow}`)))
  ).toHaveFocus();
  await userEvent.tab();
  expect(
    screen.getByText(hasTextAcrossElements(new RegExp(`^${thirdRow}`)))
  ).toHaveFocus();
  await userEvent.tab();
  expect(
    screen.getByText(hasTextAcrossElements(new RegExp(`^${fourthRow}`)))
  ).toHaveFocus();
  // The next tab event will focus the whole keyboard, so tab twice to cycle around
  await userEvent.tab();
  await userEvent.tab();
  expect(firstRowElement).toHaveFocus();

  await userEvent.keyboard('{Enter}');
  expect(screen.getByText(hasTextAcrossElements(/^QWER/))).toHaveFocus();
  await userEvent.tab();
  expect(screen.getByText(hasTextAcrossElements(/^TYU/))).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  // Need to use slower getButton here because getByText will find the child <span>
  expect(
    screen.getButton(`T${getMockAudioOnlyTextPrefix(ENGLISH)} T`)
  ).toHaveFocus();
  expect(onKeyPress).not.toHaveBeenCalled();
  await userEvent.keyboard('{Enter}');
  expect(onKeyPress).toHaveBeenCalledWith('T');
});

test('allows row/panel selection if at least one key is enabled', async () => {
  const onKeyPress = vi.fn();
  const onBackspace = vi.fn();

  render(
    <ScanPanelVirtualKeyboard
      onBackspace={onBackspace}
      onKeyPress={onKeyPress}
      keyDisabled={(k) => k.action !== ActionKey.DELETE}
    />
  );

  const firstRowButton = screen.getButton(/^Q W E R T Y U I O P/);
  expect(firstRowButton).toBeDisabled();

  const spaceDelRowButton = screen.getButton(new RegExp(`^${fourthRow}`));
  expect(spaceDelRowButton).not.toBeDisabled();

  // Click to activate the "space"/"delete" row:
  await userEvent.click(spaceDelRowButton);

  // Click again to activate the "space"/"delete" panel:
  // [TODO] This UX could be improved to require only one click to split
  // the row, since there are only 2 keys here.
  await userEvent.click(screen.getButton(/^space delete/));

  expect(screen.getButton(/space/)).toBeDisabled();
  expect(screen.getButton(/delete/)).not.toBeDisabled();
});

test("doesn't fire key events for disabled keys", async () => {
  const mPanel = 'BNM';

  const onKeyPress = vi.fn();
  const onBackspace = vi.fn();

  render(
    <ScanPanelVirtualKeyboard
      onBackspace={onBackspace}
      onKeyPress={onKeyPress}
      keyDisabled={(k) => k.value === 'M'}
    />
  );

  await userEvent.click(
    screen.getByText(hasTextAcrossElements(new RegExp(`^${thirdRow}`)))
  );
  await userEvent.click(
    screen.getByText(hasTextAcrossElements(new RegExp(`^${mPanel}`)))
  );

  await userEvent.click(screen.getButton(/\bM\b/));
  expect(onKeyPress).not.toHaveBeenCalled();
});

test('custom keymap', async () => {
  const onKeyPress = vi.fn();
  const onBackspace = vi.fn();

  render(
    <ScanPanelVirtualKeyboard
      onBackspace={onBackspace}
      onKeyPress={onKeyPress}
      keyDisabled={(k) => k.value === 'M'}
      keyMap={{
        rows: [
          [
            {
              keys: [
                { value: '😂', renderAudioString: () => 'lol' },
                {
                  value: '✨',
                  renderAudioString: () => 'magic',
                  renderLabel: () => 'magic',
                },
              ],
            },
          ],
        ],
      }}
    />
  );

  // Click twice, once for row and once for scan panel
  await userEvent.click(screen.getByText(hasTextAcrossElements(/^😂magic/)));
  await userEvent.click(screen.getByText(hasTextAcrossElements(/^😂magic/)));

  await userEvent.click(
    screen.getButton(`😂${getMockAudioOnlyTextPrefix(ENGLISH)} lol`)
  );
  expect(onKeyPress).lastCalledWith('😂');

  // Click row and panel again after focus has reset
  await userEvent.click(screen.getByText(hasTextAcrossElements(/^😂magic/)));
  await userEvent.click(screen.getByText(hasTextAcrossElements(/^😂magic/)));
  await userEvent.click(
    screen.getButton(`magic${getMockAudioOnlyTextPrefix(ENGLISH)} magic`)
  );
  expect(onKeyPress).lastCalledWith('✨');
});
