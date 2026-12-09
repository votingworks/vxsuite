import type { EnumValues } from '@votingworks/basics';
import { FOCUSABLE_AUDIO_CLASS_NAME } from '../focusable_audio.tsx';

export const PageNavigationButtonId = {
  NEXT: 'next',
  NEXT_AFTER_CONFIRM: 'next_after_confirm',
  PREVIOUS: 'previous',
  PREVIOUS_AFTER_CONFIRM: 'previous_after_confirm',
} as const;

export type PageNavigationButtonId = EnumValues<typeof PageNavigationButtonId>;

const TAB_ENABLED_ELEMENT_SELECTORS = [
  'button:not([aria-hidden="true"]):not([disabled]):not([tabindex="-1"])',
  '[role="button"]:not([aria-hidden="true"]):not([disabled]):not([tabindex="-1"])',
  `.${FOCUSABLE_AUDIO_CLASS_NAME}:not([aria-hidden="true"])`,
].join(', ');

/**
 * Selectors for elements that may be tab-enabled, but not focusable as a result
 * of being a descendant of an `aria-hidden` node.
 */
const TAB_ENABLED_ELEMENT_IN_HIDDEN_BLOCK_SELECTORS = [
  '[aria-hidden="true"] button',
  '[aria-hidden="true"] [role="button"]',
  `[aria-hidden="true"] .${FOCUSABLE_AUDIO_CLASS_NAME}`,
].join(', ');

function getTabEnabledElementsInHiddenBlocks() {
  return new Set(
    document.querySelectorAll(TAB_ENABLED_ELEMENT_IN_HIDDEN_BLOCK_SELECTORS)
  );
}

/**
 * Simulates browser `Tab`/`Shift+Tab` behavior by moving focus to the next
 * focusable element in the document, in the specified {@link direction}.
 */
export function advanceElementFocus(direction: 1 | -1): void {
  const allTabEnabledElements = document.querySelectorAll<HTMLElement>(
    TAB_ENABLED_ELEMENT_SELECTORS
  );
  const tabEnabledElementsInHiddenBlocks =
    getTabEnabledElementsInHiddenBlocks();

  const focusableElements = Array.from(allTabEnabledElements).filter(
    (e) => !tabEnabledElementsInHiddenBlocks.has(e)
  );

  if (focusableElements.length === 0) {
    return;
  }

  if (direction === -1) {
    focusableElements.reverse();
  }

  const { activeElement } = document;
  const currentIndex = focusableElements.indexOf(activeElement as HTMLElement);
  const nextIndex = (currentIndex + 1) % focusableElements.length;

  // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
  focusableElements[nextIndex]!.focus();
}

/**
 * Looks for all page navigation elements with the specified
 * {@link navigationId} or {@link navigationOnConfirmId} (if provided). If a
 * visible {@link navigationId} is found, the first element is clicked.
 * Otherwise if a visible {@link navigationOnConfirmId} is found, the first
 * element is focused.
 */
export function triggerPageNavigationButton(
  navigationId: PageNavigationButtonId,
  navigationOnConfirmId?: PageNavigationButtonId
): void {
  const hiddenElements = getTabEnabledElementsInHiddenBlocks();
  const navigationButtons = Array.from(
    document.querySelectorAll(`#${navigationId}`)
  ).filter((e) => !hiddenElements.has(e) && e instanceof HTMLElement);

  if (navigationButtons.length >= 1) {
    (navigationButtons[0] as HTMLElement).click();
    return;
  }
  if (!navigationOnConfirmId) {
    return;
  }
  const navigationOnConfirmButtons = Array.from(
    document.querySelectorAll(`#${navigationOnConfirmId}`)
  ).filter((e) => !hiddenElements.has(e) && e instanceof HTMLElement);

  if (navigationOnConfirmButtons.length >= 1) {
    (navigationOnConfirmButtons[0] as HTMLElement).focus();
  }
}
