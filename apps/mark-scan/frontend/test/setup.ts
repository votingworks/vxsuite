// https://til.hashrocket.com/posts/hzqwty5ykx-create-react-app-has-a-default-test-setup-file

import { afterAll, afterEach, beforeEach, vi } from 'vitest';
import '@votingworks/test-utils/vitest-setup';
import { TextDecoder, TextEncoder } from 'node:util';
import { cleanup, configure } from './react_testing_library.tsx';
import '../src/polyfills.ts';

configure({ asyncUtilTimeout: 5_000, reactStrictMode: true });

beforeEach(() => {
  globalThis.print = vi.fn(() => {
    throw new Error('globalThis.print() should never be called');
  });
});

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) =>
      Promise.reject(new Error(`unexpected fetch: ${String(input)}`))
    )
  );
});

afterEach(() => {
  cleanup();
});

globalThis.TextDecoder = TextDecoder as typeof globalThis.TextDecoder;
globalThis.TextEncoder = TextEncoder;

// PointerEvent is not available in jsdom, so we polyfill it with MouseEvent
if (typeof globalThis.PointerEvent === 'undefined') {
  globalThis.PointerEvent = MouseEvent as typeof PointerEvent;
}

afterAll(() => {
  vi.useRealTimers();
});
