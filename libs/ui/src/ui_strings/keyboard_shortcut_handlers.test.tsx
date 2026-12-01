import { expect, test, vi } from 'vitest';
import type { AudioControls } from '@votingworks/types';
import {
  advancePromises,
  mockUseAudioControls,
  TestLanguageCode,
} from '@votingworks/test-utils';
import { userEvent } from '@testing-library/user-event';
import { newTestContext } from '../../test/test_context.tsx';
import { KeyboardShortcutHandlers } from './keyboard_shortcut_handlers.tsx';
import {
  act,
  render,
  screen,
  waitFor,
} from '../../test/react_testing_library.tsx';
import { useCurrentLanguage } from '../hooks/use_current_language.ts';
import { Keybinding } from '../index.ts';

const { CHINESE_SIMPLIFIED, ENGLISH, SPANISH } = TestLanguageCode;
const audioControls: AudioControls = mockUseAudioControls(vi.fn);

vi.mock(import('../hooks/use_audio_controls.ts'), async (importActual) => ({
  ...(await importActual()),
  useAudioControls: () => audioControls,
}));

test('Shift+L switches display language', async () => {
  const { mockApiClient, render: renderWithContext } = newTestContext();

  mockApiClient.getAvailableLanguages.mockResolvedValue([
    CHINESE_SIMPLIFIED,
    ENGLISH,
    SPANISH,
  ]);

  let currentLanguage: string | undefined;

  function CurrentLanguageConsumer() {
    currentLanguage = useCurrentLanguage();
    return null;
  }

  renderWithContext(
    <div>
      <KeyboardShortcutHandlers />
      <CurrentLanguageConsumer />
      <span>foo</span>
    </div>
  );

  await waitFor(() => screen.getByText('foo'));

  expect(currentLanguage).toEqual(ENGLISH);

  await userEvent.keyboard(Keybinding.SWITCH_LANGUAGE);
  expect(currentLanguage).toEqual(SPANISH);

  await userEvent.keyboard(Keybinding.SWITCH_LANGUAGE);
  expect(currentLanguage).toEqual(CHINESE_SIMPLIFIED);

  await userEvent.keyboard(Keybinding.SWITCH_LANGUAGE);
  expect(currentLanguage).toEqual(ENGLISH);

  // Should be a no-op without the `Shift` key modifier:
  await userEvent.keyboard('l');
  expect(currentLanguage).toEqual(ENGLISH);
});

test.each([
  {
    key: Keybinding.TOGGLE_AUDIO,
    expectedFnCall: audioControls.toggleEnabledByUser,
  },
  {
    key: Keybinding.PLAYBACK_RATE_DOWN,
    expectedFnCall: audioControls.decreasePlaybackRate,
  },
  {
    key: Keybinding.PLAYBACK_RATE_UP,
    expectedFnCall: audioControls.increasePlaybackRate,
  },
  { key: Keybinding.TOGGLE_PAUSE, expectedFnCall: audioControls.togglePause },
  {
    key: Keybinding.TOGGLE_PAUSE.toLowerCase(),
    expectedFnCall: audioControls.togglePause,
  },
  { key: Keybinding.VOLUME_CYCLE, expectedFnCall: audioControls.cycleVolume },
  { key: Keybinding.VOLUME_DOWN, expectedFnCall: audioControls.decreaseVolume },
  { key: Keybinding.VOLUME_UP, expectedFnCall: audioControls.increaseVolume },
])(
  '"$key" key calls expected audioControls function',
  async ({ key, expectedFnCall }) => {
    render(<KeyboardShortcutHandlers />);

    await act(async () => {
      const input = key.length === 1 ? key : `{${key}}`;
      await userEvent.keyboard(input);
      await advancePromises();
    });

    expect(expectedFnCall).toHaveBeenCalled();
  }
);
