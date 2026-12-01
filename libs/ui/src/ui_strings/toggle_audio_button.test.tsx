import { expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { screen } from '../../test/react_testing_library.tsx';
import { ToggleAudioButton } from './toggle_audio_button.tsx';
import { newTestContext } from '../../test/test_context.tsx';
import { useHeadphonesPluggedIn } from '../hooks/use_headphones_plugged_in.ts';

vi.mock(import('../hooks/use_headphones_plugged_in.ts'));

const mockUseHeadphonesPluggedIn = vi.mocked(useHeadphonesPluggedIn);

test('status text corresponds to audio state', async () => {
  const { getAudioContext, render } = newTestContext();

  mockUseHeadphonesPluggedIn.mockReturnValue(true);

  render(<ToggleAudioButton />);

  await screen.findAllByText('Audio is on');
  expect(getAudioContext()!.isEnabledByUser).toEqual(true);

  await userEvent.click(screen.getButton(/mute audio/i));

  await screen.findAllByText('Audio is muted');
  expect(getAudioContext()!.isEnabledByUser).toEqual(false);

  await userEvent.click(screen.getButton(/unmute audio/i));

  await screen.findAllByText('Audio is on');
  expect(getAudioContext()!.isEnabledByUser).toEqual(true);
});

test('is disabled when headphones not detected', async () => {
  const { render } = newTestContext();

  mockUseHeadphonesPluggedIn.mockReturnValue(false);

  render(<ToggleAudioButton />);

  const button = await screen.findButton(/no headphones detected/i);
  expect(button).toBeDisabled();
});
