import { expect, test, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createUiStringsApi } from './ui_strings_api.ts';
import { UiStringsContextProvider, useCurrentLanguage } from '../index.ts';
import {
  DEFAULT_LANGUAGE_CODE,
  type FrontendLanguageContextInterface,
  useFrontendLanguageContext,
} from '../ui_strings/language_context.tsx';

test('returns default language when rendered without context', () => {
  const { result } = renderHook(() => useCurrentLanguage());

  expect(result.current).toEqual(DEFAULT_LANGUAGE_CODE);
});

test('returns current language when rendered within context', async () => {
  const api = createUiStringsApi(() => ({
    getAudioClips: vi.fn(),
    getAvailableLanguages: vi.fn().mockResolvedValue([]),
    getUiStringAudioIds: vi.fn(),
    getUiStrings: vi.fn().mockResolvedValue(null),
  }));

  function TestHookWrapper(props: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={new QueryClient()}>
        <UiStringsContextProvider {...props} api={api} noAudio />
      </QueryClientProvider>
    );
  }

  let setLanguage: FrontendLanguageContextInterface['setLanguage'];
  const { result } = renderHook(
    () => {
      setLanguage = useFrontendLanguageContext()!.setLanguage;
      return useCurrentLanguage();
    },
    { wrapper: TestHookWrapper }
  );

  await waitFor(() => expect(result.current).toEqual(DEFAULT_LANGUAGE_CODE));

  act(() => setLanguage('es-US'));
  await waitFor(() => expect(result.current).toEqual('es-US'));
});
