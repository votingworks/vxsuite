import { beforeAll, expect, test, vi } from 'vitest';
import { mockUseAudioControls } from '@votingworks/test-utils';
import type React from 'react';
import { assert } from '@votingworks/basics';
import { simulateKeyPress as baseSimulateKeyPress } from './test_utils.tsx';
import { UiString } from '../ui_strings/ui_string.tsx';
import {
  type AccessibleControllerHelpStrings,
  type AccessibleControllerIllustrationProps,
  AccessibleControllerSandbox,
} from './accessible_controller_sandbox.tsx';
import { act, screen } from '../../test/react_testing_library.tsx';
import { Keybinding } from '../keybindings.ts';
import { newTestContext } from '../../test/test_context.tsx';

const mockAudioControls = mockUseAudioControls(vi.fn);

vi.mock(import('../ui_strings/ui_string.tsx'), async (importActual) => ({
  ...(await importActual()),
  UiString: vi.fn(),
}));

vi.mock(import('../hooks/use_audio_controls.ts'), async (importActual) => ({
  ...(await importActual()),
  useAudioControls: () => mockAudioControls,
}));

function newRenderer() {
  let lastReadElement: HTMLElement;

  const mockOnClick = vi.fn().mockImplementation((event: MouseEvent) => {
    assert(event.target instanceof HTMLElement);
    lastReadElement = event.target;
  });

  const { render } = newTestContext();

  function renderWithMockScreenReader(ui: React.ReactNode) {
    return render(<div onClickCapture={mockOnClick}>{ui}</div>);
  }

  return {
    expectLastMockScreenReaderContent: (textContent: string) =>
      expect(lastReadElement).toHaveTextContent(textContent),
    renderWithMockScreenReader,
  };
}

async function simulateKeyPress(key: string) {
  await baseSimulateKeyPress(key);
  act(() => {
    vi.advanceTimersByTime(0);
  });
}

type MockIllustrationButton =
  | typeof Keybinding.PAGE_NEXT
  | typeof Keybinding.PAGE_PREVIOUS;
type MockIllustrationProps =
  AccessibleControllerIllustrationProps<MockIllustrationButton>;

function MockIllustration(props: MockIllustrationProps) {
  const { highlight } = props;
  return <div>MockIllustration - highlight:{highlight}</div>;
}

function expectMockIllustrationProps(highlight?: MockIllustrationButton) {
  screen.getByText(`MockIllustration - highlight:${highlight || ''}`);
}

beforeAll(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
  });
});

test('provides audio feedback for all relevant buttons', async () => {
  vi.mocked(UiString).mockImplementation((p) => <span>{p.uiStringKey}</span>);

  const { expectLastMockScreenReaderContent, renderWithMockScreenReader } =
    newRenderer();

  const helpStrings: AccessibleControllerHelpStrings<MockIllustrationButton> = {
    [Keybinding.PAGE_NEXT]: 'helpBmdControllerButtonPageNext',
    [Keybinding.PAGE_PREVIOUS]: 'helpBmdControllerButtonPagePrevious',
  };

  renderWithMockScreenReader(
    <AccessibleControllerSandbox
      feedbackStringKeys={helpStrings}
      illustration={MockIllustration}
      introAudioStringKey="instructionsBmdControllerSandboxMarkScan"
    />
  );

  await screen.findByRole('heading', { name: /controller help/i });

  await vi.waitFor(() =>
    expectLastMockScreenReaderContent(
      'instructionsBmdControllerSandboxMarkScan'
    )
  );
  expectMockIllustrationProps(undefined);

  await simulateKeyPress(Keybinding.PAGE_NEXT);
  expectLastMockScreenReaderContent('helpBmdControllerButtonPageNext');
  expectMockIllustrationProps(Keybinding.PAGE_NEXT);

  await simulateKeyPress(Keybinding.PAGE_PREVIOUS);
  expectLastMockScreenReaderContent('helpBmdControllerButtonPagePrevious');
  expectMockIllustrationProps(Keybinding.PAGE_PREVIOUS);

  // Expect no screen reader events for unconfigured keybindings:
  await simulateKeyPress(Keybinding.FOCUS_NEXT);
  await simulateKeyPress(Keybinding.SELECT);
  expectLastMockScreenReaderContent('helpBmdControllerButtonPagePrevious');
  expectMockIllustrationProps(undefined);
});

test('treats lowercase letter keys as their uppercase keybindings', async () => {
  vi.mocked(UiString).mockImplementation((p) => <span>{p.uiStringKey}</span>);

  const { expectLastMockScreenReaderContent, renderWithMockScreenReader } =
    newRenderer();

  type PauseButton = typeof Keybinding.TOGGLE_PAUSE;
  function PauseIllustration(
    props: AccessibleControllerIllustrationProps<PauseButton>
  ) {
    const { highlight } = props;
    return <div>PauseIllustration - highlight:{highlight}</div>;
  }

  renderWithMockScreenReader(
    <AccessibleControllerSandbox<PauseButton>
      feedbackStringKeys={{
        [Keybinding.TOGGLE_PAUSE]: 'helpBmdControllerButtonTogglePause',
      }}
      illustration={PauseIllustration}
      introAudioStringKey="instructionsBmdControllerSandboxMark"
    />
  );
  await screen.findByRole('heading', { name: /controller help/i });

  await simulateKeyPress(Keybinding.TOGGLE_PAUSE.toLowerCase());
  expectLastMockScreenReaderContent('helpBmdControllerButtonTogglePause');
  screen.getByText(`PauseIllustration - highlight:${Keybinding.TOGGLE_PAUSE}`);
});

test('force-enables audio and disables audio controls while active', async () => {
  vi.mocked(UiString).mockImplementation((p) => <span>{p.uiStringKey}</span>);

  const helpStrings: AccessibleControllerHelpStrings<MockIllustrationButton> = {
    [Keybinding.PAGE_NEXT]: 'helpBmdControllerButtonPageNext',
    [Keybinding.PAGE_PREVIOUS]: 'helpBmdControllerButtonPagePrevious',
  };

  const { render } = newTestContext();
  const { rerender } = render(<div>Regular Voter Screen</div>);

  await screen.findByText('Regular Voter Screen');

  rerender(
    <AccessibleControllerSandbox
      feedbackStringKeys={helpStrings}
      illustration={MockIllustration}
      introAudioStringKey="instructionsBmdControllerSandboxMarkScan"
    />
  );

  await screen.findByRole('heading', { name: /controller help/i });
  expect(mockAudioControls.setControlsEnabled).toHaveBeenLastCalledWith(false);
  expect(mockAudioControls.setIsEnabledByUser).toHaveBeenLastCalledWith(true);

  // Reset audio control mocks so we can verify there are no further calls to
  // `setIsEnabledByUser`:
  mockAudioControls.setIsEnabledByUser.mockReset();
  mockAudioControls.setControlsEnabled.mockReset();

  rerender(<div>Regular Voter Screen</div>);

  await screen.findByText('Regular Voter Screen');
  expect(mockAudioControls.setControlsEnabled).toHaveBeenLastCalledWith(true);
  expect(mockAudioControls.setIsEnabledByUser).not.toHaveBeenCalled();
});
