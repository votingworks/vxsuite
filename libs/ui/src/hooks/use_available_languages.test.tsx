import { expect, test, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { TestLanguageCode } from '@votingworks/test-utils';
import { createUiStringsApi } from './ui_strings_api.ts';
import { useAvailableLanguages } from './use_available_languages.ts';
import { UiStringsContextProvider } from '../ui_strings/index.ts';
import { DEFAULT_LANGUAGE_CODE } from '../ui_strings/language_context.tsx';
import { renderHook, waitFor } from '../../test/react_testing_library.tsx';

const { ENGLISH, SPANISH } = TestLanguageCode;

test('returns available languages from backend', async () => {
  const mockApi = createUiStringsApi(() => ({
    getAudioClips: vi.fn(),
    getAvailableLanguages: vi.fn().mockResolvedValue([ENGLISH, SPANISH]),
    getUiStringAudioIds: vi.fn(),
    getUiStrings: vi.fn().mockResolvedValue(null),
  }));

  function TestHookWrapper(props: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={new QueryClient()}>
        <UiStringsContextProvider {...props} api={mockApi} noAudio />
      </QueryClientProvider>
    );
  }

  const { result } = renderHook(() => useAvailableLanguages(), {
    wrapper: TestHookWrapper,
  });

  await waitFor(() => expect(result.current).toEqual([ENGLISH, SPANISH]));
});

test('returns only default language when rendered without context', () => {
  const { result } = renderHook(() => useAvailableLanguages());

  expect(result.current).toEqual([DEFAULT_LANGUAGE_CODE]);
});
