import { useAudioContext } from '../ui_strings/audio_context.tsx';

export function useAudioEnabledByUser(): boolean {
  return useAudioContext()?.isEnabledByUser || false;
}
