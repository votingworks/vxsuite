import React from 'react';
import { useAudioContext } from '../ui_strings/audio_context.tsx';

/**
 * Silences screen reader audio while {@link shouldMute} is true, without
 * changing the voter's audio on/off setting.
 */
export function useMuteAudio(shouldMute: boolean): void {
  const setIsMutedBySystem = useAudioContext()?.setIsMutedBySystem;

  React.useEffect(() => {
    if (!shouldMute || !setIsMutedBySystem) return;

    setIsMutedBySystem(true);
    return () => setIsMutedBySystem(false);
  }, [shouldMute, setIsMutedBySystem]);
}
