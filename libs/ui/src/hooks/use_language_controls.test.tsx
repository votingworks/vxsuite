import { expect, test, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { TestLanguageCode } from '@votingworks/test-utils';
import { useLanguageControls } from './use_language_controls.ts';
import { createUiStringsApi } from './ui_strings_api.ts';
import { useCurrentLanguage } from './use_current_language.ts';
import { UiStringsContextProvider } from '../ui_strings/index.ts';
import { act, renderHook, waitFor } from '../../test/react_testing_library.tsx';

const { ENGLISH, SPANISH } = TestLanguageCode;

test('returns external-facing language context API', async () => {
  const mockApi = createUiStringsApi(() => ({
    getAudioClips: vi.fn(),
    getAvailableLanguages: vi.fn().mockResolvedValue([]),
    getUiStringAudioIds: vi.fn(),
    getUiStrings: vi.fn().mockResolvedValue(null),
  }));

  function TestContextWrapper(props: { children: React.ReactNode }) {
    const { children } = props;

    return (
      <QueryClientProvider client={new QueryClient()}>
        <UiStringsContextProvider api={mockApi} noAudio>
          {children}
        </UiStringsContextProvider>
      </QueryClientProvider>
    );
  }

  const { result } = renderHook(
    () => ({
      currentLanguage: useCurrentLanguage(),
      controls: useLanguageControls(),
    }),
    {
      wrapper: TestContextWrapper,
    }
  );

  await waitFor(() => expect(result.current).toBeTruthy());

  expect(result.current.currentLanguage).toEqual(ENGLISH);

  act(() => result.current.controls.setLanguage(SPANISH));
  expect(result.current.currentLanguage).toEqual(SPANISH);

  act(() => result.current.controls.reset());
  expect(result.current.currentLanguage).toEqual(ENGLISH);
});

test('returns no-op API when no language context is present', () => {
  const { result } = renderHook(() => ({
    currentLanguage: useCurrentLanguage(),
    controls: useLanguageControls(),
  }));

  expect(result.current.currentLanguage).toEqual(ENGLISH);

  act(() => result.current.controls.setLanguage(SPANISH));
  expect(result.current.currentLanguage).toEqual(ENGLISH);

  act(() => result.current.controls.reset());
  expect(result.current.currentLanguage).toEqual(ENGLISH);
});
