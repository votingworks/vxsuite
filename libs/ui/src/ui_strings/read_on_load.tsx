import React from 'react';
import { useLocation } from 'react-router-dom';
import { styled } from '../styled.ts';
import { useAudioContext } from './audio_context.tsx';

const Container = styled.div``;

export type ReadOnLoadProps = React.ComponentProps<typeof Container>;

/**
 * Returns the react-router location state if a react-router context exists,
 * without failing if there isn't one available.
 *
 * Allows us to conditionally use router-aware logic in {@link ReadOnLoad}
 * without requiring a react-router context.
 */
function useLocationIfAvailable() {
  try {
    // oxlint-disable-next-line react/rules-of-hooks -- called unconditionally; the catch handles a missing provider
    return useLocation();
  } catch {
    return undefined;
  }
}

/**
 * On initial render, this triggers an audio read-out of any descendant
 * `UiString` elements rendered within (in order of appearance in the DOM), if
 * audio playback is enabled.
 *
 * Re-triggers a read-out on subsequent route changes, if applicable, or whenever
 * audio playback is newly enabled.
 *
 * NOTE: Intended for use as a single instance on any given app screen. If
 * multiple instances are present on screen, audio will be played only for
 * content within the last `ReadOnLoad` instance.
 */
export function ReadOnLoad(props: ReadOnLoadProps): JSX.Element {
  const { as = 'div', children, className, ...rest } = props;

  const location = useLocationIfAvailable();
  const currentUrl = location?.pathname;

  const audioContext = useAudioContext();
  const isInAudioContext = Boolean(audioContext);

  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!containerRef.current || !isInAudioContext) {
      return;
    }

    // Clear pre-existing active focus first, if any.
    // Avoids any controls that trigger the render of a `ReadOnLoad` component
    // holding focus and preventing the following `focus`/`click` events from
    // working (e.g. persistent page navigation buttons).
    const { activeElement } = document;
    // @coverage-defer
    if (
      activeElement instanceof HTMLElement ||
      // @coverage-exclude
      activeElement instanceof SVGElement
    ) {
      activeElement.blur();
    }

    containerRef.current.focus();
    containerRef.current.click();
  }, [currentUrl, isInAudioContext]);

  return (
    <Container {...rest} as={as} className={className} ref={containerRef}>
      {children}
    </Container>
  );
}
