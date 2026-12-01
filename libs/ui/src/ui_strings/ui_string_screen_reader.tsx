import React from 'react';

import { type Optional, assertDefined } from '@votingworks/basics';

import { useAudioContext } from './audio_context.tsx';
import { getDeepValue } from './get_deep_value.ts';
import { type ClipParams, PlayAudioClips } from './play_audio_clips.tsx';
import { useCurrentLanguage } from '../hooks/use_current_language.ts';
import { UiStringAudioDataAttributeName } from './with_audio.tsx';
import {
  RATE_CHANGE_FEEDBACK_STRING_KEYS,
  VOLUME_CHANGE_FEEDBACK_STRING_KEYS,
} from './app_strings.tsx';
import {
  AudioVolume,
  getDecreasedVolume,
  getIncreasedVolume,
} from './audio_volume.ts';
import { PLAYBACK_RATES, type PlaybackRate } from './audio_playback_rate.ts';

const EMPTY_CLIP_QUEUE: ClipParams[] = [];

export interface UiStringScreenReaderProps {
  children?: React.ReactNode;
}

interface UiStringParams {
  i18nKey: string;
  languageCode: string;
}

export interface UiStringScreenReaderContextInterface {
  cycleVolume: () => void;
  decreasePlaybackRate: () => void;
  decreaseVolume: () => void;
  increasePlaybackRate: () => void;
  increaseVolume: () => void;
  isAudioActive: boolean;
  /** Replays audio for any `UiString`s currently under focus. */
  replay: () => void;
}

export const UiStringScreenReaderContext =
  React.createContext<Optional<UiStringScreenReaderContextInterface>>(
    undefined
  );

export function useUiStringScreenReaderContext(): Optional<UiStringScreenReaderContextInterface> {
  return React.useContext(UiStringScreenReaderContext);
}

/**
 * True when audio is enabled and the screen reader has clips queued for
 * playback (either UI string readout or audio feedback).
 */
export function useScreenReaderActive(): boolean {
  const ctx = useUiStringScreenReaderContext();
  return ctx?.isAudioActive ?? false;
}

function useVolumeControls(params: {
  playVolumeChangeFeedback: (uiStringQueue: UiStringParams[]) => void;
}) {
  const { playVolumeChangeFeedback } = params;

  const currentLanguageCode = useCurrentLanguage();
  const { setVolume: baseSetVolume, volume } = assertDefined(useAudioContext());

  /**
   * Updates output volume and, if no screen reader audio is already in
   * progress, announces the volume level.
   */
  const setVolume = React.useCallback(
    (newVolume: AudioVolume) => {
      baseSetVolume(newVolume);
      playVolumeChangeFeedback([
        {
          i18nKey: VOLUME_CHANGE_FEEDBACK_STRING_KEYS[newVolume],
          languageCode: currentLanguageCode,
        },
      ]);
    },
    [baseSetVolume, currentLanguageCode, playVolumeChangeFeedback]
  );

  const cycleVolume = React.useCallback(() => {
    if (volume === AudioVolume.MAXIMUM) {
      setVolume(AudioVolume.MINIMUM);
      return;
    }

    setVolume(getIncreasedVolume(volume));
  }, [setVolume, volume]);

  const increaseVolume = React.useCallback(
    () => setVolume(getIncreasedVolume(volume)),
    [setVolume, volume]
  );

  const decreaseVolume = React.useCallback(
    () => setVolume(getDecreasedVolume(volume)),
    [setVolume, volume]
  );

  return { cycleVolume, decreaseVolume, increaseVolume };
}

function usePlaybackRateControls(params: {
  playRateChangeFeedback: (uiStringQueue: UiStringParams[]) => void;
}) {
  const { playRateChangeFeedback } = params;

  const currentLanguageCode = useCurrentLanguage();
  const { playbackRate, decreasePlaybackRate, increasePlaybackRate } =
    assertDefined(useAudioContext());

  const announceFeedback = React.useCallback(
    (newRate: PlaybackRate) => {
      playRateChangeFeedback([
        {
          i18nKey: RATE_CHANGE_FEEDBACK_STRING_KEYS[newRate],
          languageCode: currentLanguageCode,
        },
      ]);
    },
    [currentLanguageCode, playRateChangeFeedback]
  );

  const decrease = React.useCallback(() => {
    const currentIdx = PLAYBACK_RATES.indexOf(playbackRate);
    const newIdx = Math.max(0, currentIdx - 1);
    decreasePlaybackRate();
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    announceFeedback(PLAYBACK_RATES[newIdx]!);
  }, [announceFeedback, decreasePlaybackRate, playbackRate]);

  const increase = React.useCallback(() => {
    const currentIdx = PLAYBACK_RATES.indexOf(playbackRate);
    const newIdx = Math.min(PLAYBACK_RATES.length - 1, currentIdx + 1);
    increasePlaybackRate();
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    announceFeedback(PLAYBACK_RATES[newIdx]!);
  }, [announceFeedback, increasePlaybackRate, playbackRate]);

  return { decreasePlaybackRate: decrease, increasePlaybackRate: increase };
}

/**
 * Monitors the DOM for click/focus user actions and plays back associated audio
 * for all <UiString> elements within the event target.
 */
export function UiStringScreenReader(
  props: UiStringScreenReaderProps
): React.ReactNode {
  const { children } = props;
  const [activeEvent, setActiveEvent] = React.useState<Event>();
  const [uiStringQueue, setUiStringQueue] = React.useState<UiStringParams[]>();
  const [audioFeedbackQueue, setAudioFeedbackQueue] =
    React.useState<UiStringParams[]>();

  const { cycleVolume, decreaseVolume, increaseVolume } = useVolumeControls({
    playVolumeChangeFeedback: setAudioFeedbackQueue,
  });

  const { decreasePlaybackRate, increasePlaybackRate } =
    usePlaybackRateControls({
      playRateChangeFeedback: setAudioFeedbackQueue,
    });

  const { api, isPlaybackActive, setIsPaused } = assertDefined(
    useAudioContext(),
    'Audio context not defined'
  );
  const currentLanguageCode = useCurrentLanguage();

  const activeLanguages = new Set(
    [...(uiStringQueue || []), ...(audioFeedbackQueue || [])].map(
      (s) => s.languageCode
    )
  );
  const audioIdQueries = api.getAudioIds.useQueries([...activeLanguages]);

  // Wrap `isPlaybackActive` and `setIsPaused` in refs, so we can use it in the
  // event listener effect without needing to unload and re-load the effect when
  // the values change:
  const isPlaybackActiveRef = React.useRef(isPlaybackActive);
  React.useEffect(() => {
    isPlaybackActiveRef.current = isPlaybackActive;
  }, [isPlaybackActive]);

  const setIsPausedRef = React.useRef(setIsPaused);
  React.useEffect(() => {
    setIsPausedRef.current = setIsPaused;
  }, [setIsPaused]);

  //
  // Register click/focus handlers:
  //
  React.useEffect(() => {
    function onFocusOrClick(event: Event) {
      setActiveEvent(undefined);

      // Run in the next tick to allow any UI updates related to the event to
      // occur before "reading" the `UiString`s.
      window.setTimeout(() => {
        setActiveEvent(event);

        // In case playback was paused for a previous event, unpause to ensure
        // that the user receives audio feedback for this next event.
        if (isPlaybackActiveRef.current) {
          setIsPausedRef.current(false);
        }
      });
    }

    function onBlur() {
      setActiveEvent(undefined);
    }

    document.addEventListener('click', onFocusOrClick, { capture: true });
    document.addEventListener('focus', onFocusOrClick, { capture: true });
    document.addEventListener('blur', onBlur, { capture: true });

    return () => {
      document.removeEventListener('click', onFocusOrClick, { capture: true });
      document.removeEventListener('focus', onFocusOrClick, { capture: true });
      document.removeEventListener('blur', onBlur, { capture: true });
    };
  }, []);

  //
  // Extract and queue up i18n keys within the event target:
  //
  React.useEffect(() => {
    setUiStringQueue(undefined);
    setAudioFeedbackQueue(undefined);

    // Clear the playback queue if the active event has been cleared:
    if (!activeEvent) {
      return;
    }

    const { target } = activeEvent;

    // @coverage-exclude: tough to test firing click events on non-elements
    if (!(target instanceof Element)) {
      return;
    }

    // Ignore event if the target element has since been removed from the DOM.
    // (e.g. a button click event that triggers page navigation.)
    if (!window.document.body.contains(target)) {
      return;
    }

    const { I18N_KEY, LANGUAGE_CODE } = UiStringAudioDataAttributeName;
    const audioElements = target.querySelectorAll(`[${I18N_KEY}]`);
    const newI18nKeys: UiStringParams[] = [];

    for (const audioElement of audioElements.values()) {
      const i18nKey = audioElement.getAttribute(I18N_KEY);
      const languageCode = audioElement.getAttribute(LANGUAGE_CODE);

      // @coverage-defer
      if (i18nKey && languageCode) {
        newI18nKeys.push({ i18nKey, languageCode });
      }
    }

    if (newI18nKeys.length > 0) {
      setUiStringQueue(newI18nKeys);
    }
  }, [activeEvent]);

  const replay = React.useCallback(() => {
    if (activeEvent?.target) {
      activeEvent.target.dispatchEvent(new Event('focus', { bubbles: true }));
    }
  }, [activeEvent]);

  //
  // When display language changes, stop playback and replay audio for focused
  // element(s) in the new language:
  //
  const previousLanguageRef = React.useRef(currentLanguageCode);
  React.useEffect(() => {
    if (currentLanguageCode === previousLanguageRef.current) {
      return;
    }

    // Replay audio for the active event, if any, in the new language:
    replay();

    previousLanguageRef.current = currentLanguageCode;
  }, [currentLanguageCode, replay]);

  let clipQueue = EMPTY_CLIP_QUEUE;

  const isDataReady = Object.values(audioIdQueries).every((q) => q.isSuccess);
  // @coverage-defer
  if (isDataReady) {
    // To avoid interrupting in-progress screen reader audio, only play audio
    // feedback if the UI string audio queue is empty:
    const audioStringQueue = uiStringQueue || audioFeedbackQueue || [];

    clipQueue = audioStringQueue.flatMap(({ i18nKey, languageCode }) => {
      const audioIdMappings = assertDefined(
        audioIdQueries[languageCode],
        `audioIdQueries[${languageCode}] not defined`
      ).data;
      const matchingAudioIds = getDeepValue(audioIdMappings, i18nKey);

      if (!Array.isArray(matchingAudioIds)) {
        // TODO(kofi): start asserting that audio ID data is available once
        // we're sure it won't break for dev fixtures.
        return [];
      }

      return matchingAudioIds.map((audioId): ClipParams => ({
        audioId,
        languageCode,
      }));
    });
  }

  const memoizedClipQueue = React.useMemo(
    () => clipQueue,
    // Using a stringified audioId queue as a proxy for deep equality here to
    // make sure the `PlayAudioClips.clips` prop value only changes when the
    // queue is cleared/changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clipQueue.map((c) => c.audioId).join(',')]
  );

  const onDone = React.useCallback(() => {
    setUiStringQueue(undefined);
    setAudioFeedbackQueue(undefined);
  }, []);

  const isAudioActive = isPlaybackActive && clipQueue.length > 0;

  return (
    <UiStringScreenReaderContext.Provider
      value={{
        cycleVolume,
        decreasePlaybackRate,
        decreaseVolume,
        increasePlaybackRate,
        increaseVolume,
        isAudioActive,
        replay,
      }}
    >
      {isPlaybackActive && (
        <PlayAudioClips clips={memoizedClipQueue} onDone={onDone} />
      )}
      {children}
    </UiStringScreenReaderContext.Provider>
  );
}
