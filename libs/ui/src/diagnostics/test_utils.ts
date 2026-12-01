import type * as vitest from 'vitest';
import { within } from '@testing-library/react';
import { assertDefined } from '@votingworks/basics';
import type { VxScreen } from '../themes/render_with_themes.tsx';
import type { DiagnosticSectionTitle } from './types.ts';

function expectTextInSection(
  expect: typeof vitest.expect,
  screen: VxScreen,
  headerText: string,
  expectedText: string | RegExp
) {
  const section = screen.getByText(headerText).closest('section');
  expect(
    within(
      assertDefined(
        section,
        `Couldn't find section with header '${headerText}'`
      )
    ).getByText(expectedText)
  ).toBeDefined();
}

export function expectConnectionStatus(
  expect: typeof vitest.expect,
  screen: VxScreen,
  headerText: DiagnosticSectionTitle,
  connectionStatusText: string
): void {
  expectTextInSection(expect, screen, headerText, connectionStatusText);
}

export function expectDiagnosticResult(
  expect: typeof vitest.expect,
  screen: VxScreen,
  headerText: DiagnosticSectionTitle,
  passed: boolean
): void {
  expectTextInSection(
    expect,
    screen,
    headerText,
    passed ? /test passed/ : /test failed/
  );
}
