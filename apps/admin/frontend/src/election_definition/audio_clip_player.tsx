import type { Buffer } from 'node:buffer';
import { useMemo, useRef, useState } from 'react';
import { assertDefined } from '@votingworks/basics';
import { Button, Icons, styled } from '@votingworks/ui';

const Container = styled.div`
  background: ${(p) => p.theme.colors.containerLow};
  border: ${(p) => p.theme.sizes.bordersRem.hairline}rem solid
    ${(p) => p.theme.colors.outline};
  border-radius: ${(p) => p.theme.sizes.borderRadiusRem}rem;
  overflow: hidden;
  width: 100%;
`;

const Controls = styled.div`
  align-items: center;
  display: flex;
  gap: 0.5rem;
  padding: 0.25rem 1rem 0.25rem 0.25rem;
`;

const Scrubber = styled.input<{ progress: number }>`
  appearance: none;
  background: transparent;
  border: none;
  border-radius: 0;
  cursor: pointer;
  flex: 1;
  height: 1.5rem;
  margin: 0;
  margin-top: 0.125rem;
  min-width: 8rem;
  padding: 0;

  &::-webkit-slider-runnable-track {
    background: linear-gradient(
      to right,
      ${(p) => p.theme.colors.onBackgroundMuted} ${(p) => p.progress}%,
        ${(p) => p.theme.colors.outline} ${(p) => p.progress}%
    );
    border-radius: 0.25rem;
    height: 0.5rem;
  }

  &::-webkit-slider-thumb {
    appearance: none;
    background: ${(p) => p.theme.colors.onBackground};
    border: none;
    border-radius: 50%;
    height: 1.25rem;
    margin-top: -0.375rem;
    width: 1.25rem;
  }

  &:disabled {
    background: transparent;
    border-style: none;
    cursor: not-allowed;
    opacity: 0.5;
  }

  &:focus {
    background: transparent;
  }
`;

const PlayButton = styled(Button)`
  min-width: 6.5rem;
  padding-left: 0.75rem;
  padding-right: 0.75rem;
`;

const Time = styled.span`
  font-variant-numeric: tabular-nums;
  margin-left: 0.75rem;
  white-space: nowrap;
`;

const ErrorMessage = styled.div`
  align-items: center;
  background: ${(p) => p.theme.colors.dangerContainer};
  border-top: ${(p) => p.theme.sizes.bordersRem.hairline}rem solid
    ${(p) => p.theme.colors.outline};
  color: ${(p) => p.theme.colors.danger};
  display: flex;
  font-weight: ${(p) => p.theme.sizes.fontWeight.semiBold};
  gap: 0.5rem;
  padding: 0.5rem 1rem;
`;

function formatTime(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function Player({ src }: { src?: string }): JSX.Element {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [hasError, setHasError] = useState(false);
  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;
  const isLoading = src === undefined;
  const playOrPause = isPlaying ? 'Pause' : 'Play';

  function togglePlayOrPause() {
    const audio = assertDefined(audioRef.current);
    if (audio.paused) {
      void audio.play().catch(() => undefined);
    } else {
      audio.pause();
    }
  }

  function seek(time: number) {
    assertDefined(audioRef.current).currentTime = time;
    setCurrentTime(time);
  }

  return (
    <Container>
      <Controls>
        {/* oxlint-disable-next-line jsx-a11y/media-has-caption */}
        <audio
          ref={audioRef}
          src={src}
          onError={() => setHasError(true)}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onDurationChange={(e) => {
            const newDuration = e.currentTarget.duration;
            setDuration(Number.isFinite(newDuration) ? newDuration : 0);
          }}
        />
        <PlayButton
          fill="transparent"
          icon={playOrPause}
          onPress={togglePlayOrPause}
          disabled={hasError || isLoading}
        >
          {playOrPause}
        </PlayButton>
        <Scrubber
          type="range"
          aria-label="Seek"
          min={0}
          max={duration}
          step="any"
          value={currentTime}
          disabled={duration === 0}
          onChange={(e) => seek(e.target.valueAsNumber)}
          progress={Math.round(progress)}
        />
        <Time>
          {formatTime(currentTime)} / {formatTime(duration)}
        </Time>
      </Controls>
      {hasError && (
        <ErrorMessage>
          <Icons.Danger color="danger" />
          Audio cannot be played
        </ErrorMessage>
      )}
    </Container>
  );
}

export function AudioClipPlayer({
  audioData,
}: {
  audioData?: Buffer;
}): JSX.Element {
  const src = useMemo(
    () => audioData && `data:audio/mpeg;base64,${audioData.toString('base64')}`,
    [audioData]
  );
  // Reset all internal state when the src changes by passing it as key
  return <Player key={src} src={src} />;
}
