import type { AudioControls } from '@votingworks/types';
import { useAudioContext } from '../ui_strings/audio_context.tsx';
import { useUiStringScreenReaderContext } from '../ui_strings/ui_string_screen_reader.tsx';

function noOp() {}

/**
 * Provides an API for modifying UiString screen reader audio settings.
 *
 * Returns a stubbed-out no-op API for convenience/ease-of-testing, when used
 * without a parent `UiStringsAudioContext`.
 */
export function useAudioControls(): AudioControls {
  const audioContext = useAudioContext();
  const screenReaderContext = useUiStringScreenReaderContext();

  return {
    cycleVolume: screenReaderContext?.cycleVolume || noOp,
    decreasePlaybackRate: screenReaderContext?.decreasePlaybackRate || noOp,
    decreaseVolume: screenReaderContext?.decreaseVolume || noOp,
    increasePlaybackRate: screenReaderContext?.increasePlaybackRate || noOp,
    increaseVolume: screenReaderContext?.increaseVolume || noOp,
    reset: audioContext?.reset || noOp,
    replay: screenReaderContext?.replay || noOp,
    setControlsEnabled: audioContext?.setControlsEnabled || noOp,
    setIsEnabledByUser: audioContext?.setIsEnabledByUser || noOp,
    toggleEnabledByUser: audioContext?.toggleEnabledByUser || noOp,
    togglePause: audioContext?.togglePause || noOp,
  };
}
