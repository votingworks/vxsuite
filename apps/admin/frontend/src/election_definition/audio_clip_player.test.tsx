import { Buffer } from 'node:buffer';
import { beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { assertDefined } from '@votingworks/basics';
import {
  fireEvent,
  render,
  screen,
} from '../../test/react_testing_library.tsx';
import { AudioClipPlayer } from './audio_clip_player.tsx';

let isPaused: boolean;

beforeEach(() => {
  isPaused = true;
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(
    () => isPaused
  );
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function play(
    this: HTMLMediaElement
  ) {
    isPaused = false;
    fireEvent.play(this);
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(
    function pause(this: HTMLMediaElement) {
      if (isPaused) return;
      isPaused = true;
      fireEvent.pause(this);
    }
  );
});

function renderPlayer(audioData = Buffer.from('ID3 clip A')) {
  const result = render(<AudioClipPlayer audioData={audioData} />);
  return {
    ...result,
    getAudio: () => assertDefined(result.container.querySelector('audio')),
  };
}

function setDuration(audio: HTMLAudioElement, duration: number) {
  Object.defineProperty(audio, 'duration', {
    value: duration,
    configurable: true,
  });
  fireEvent.durationChange(audio);
}

test('plays and pauses the clip and shows its progress', async () => {
  const { getAudio } = renderPlayer(Buffer.from('ID3 clip B'));
  const audio = getAudio();
  expect(audio).toHaveAttribute(
    'src',
    'data:audio/mpeg;base64,SUQzIGNsaXAgQg=='
  );
  screen.getByText('0:00 / 0:00');
  expect(screen.getByLabelText('Seek')).toBeDisabled();

  setDuration(audio, 65.4);
  screen.getByText('0:00 / 1:05');
  expect(screen.getByLabelText('Seek')).toBeEnabled();
  expect(screen.getByLabelText('Seek')).toHaveAttribute('max', '65.4');

  await userEvent.click(screen.getButton('Play'));
  expect(isPaused).toEqual(false);
  screen.getButton('Pause');
  expect(screen.queryButton('Play')).not.toBeInTheDocument();

  audio.currentTime = 5.9;
  fireEvent.timeUpdate(audio);
  screen.getByText('0:05 / 1:05');
  expect(screen.getByLabelText('Seek')).toHaveValue('5.9');

  await userEvent.click(screen.getButton('Pause'));
  expect(isPaused).toEqual(true);
  screen.getButton('Play');
});

test('shows error message and disables when the clip cannot be loaded', () => {
  const { getAudio, rerender } = renderPlayer(Buffer.from('ID3 clip A'));
  fireEvent.error(getAudio());

  screen.getByText('Audio cannot be played');
  expect(screen.getButton('Play')).toBeDisabled();
  expect(screen.getByLabelText('Seek')).toBeDisabled();

  rerender(<AudioClipPlayer audioData={Buffer.from('ID3 clip C')} />);
  expect(screen.queryByText('Audio cannot be played')).not.toBeInTheDocument();
  expect(screen.getButton('Play')).toBeEnabled();
});

test('doesnt crash when the clip cannot be played', async () => {
  const catchSpy = vi.fn();
  vi.mocked(HTMLMediaElement.prototype.play).mockImplementationOnce(() => {
    const failedPlay = Promise.reject(
      new DOMException('no supported source', 'NotSupportedError')
    );
    vi.spyOn(failedPlay, 'catch').mockImplementation(function spiedCatch(
      this: Promise<void>,
      onRejected
    ) {
      catchSpy();
      return this.then(undefined, onRejected);
    });
    return failedPlay;
  });
  renderPlayer();

  await userEvent.click(screen.getButton('Play'));
  expect(catchSpy).toHaveBeenCalledTimes(1);
  screen.getButton('Play');
  expect(screen.queryButton('Pause')).not.toBeInTheDocument();
});

test('seeks to the position chosen with the scrubber', () => {
  const { getAudio } = renderPlayer();
  setDuration(getAudio(), 120);

  fireEvent.change(screen.getByLabelText('Seek'), { target: { value: '90' } });
  expect(getAudio().currentTime).toEqual(90);
  screen.getByText('1:30 / 2:00');
});

test('shows no duration if duration is infinite', () => {
  const { getAudio } = renderPlayer();
  setDuration(getAudio(), Number.POSITIVE_INFINITY);
  screen.getByText('0:00 / 0:00');
  expect(screen.getByLabelText('Seek')).toBeDisabled();
});

test('starts over with a new clip', async () => {
  const { getAudio, rerender } = renderPlayer(Buffer.from('ID3 clip A'));
  setDuration(getAudio(), 10);
  await userEvent.click(screen.getButton('Play'));
  screen.getButton('Pause');

  rerender(<AudioClipPlayer audioData={Buffer.from('ID3 clip C')} />);
  expect(getAudio()).toHaveAttribute(
    'src',
    'data:audio/mpeg;base64,SUQzIGNsaXAgQw=='
  );
  screen.getButton('Play');
  screen.getByText('0:00 / 0:00');
});
