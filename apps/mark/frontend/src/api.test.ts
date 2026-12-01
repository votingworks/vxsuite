import { expect, test } from 'vitest';
import { suppressingConsoleOutput } from '@votingworks/test-utils';
import { renderHook } from '../test/react_testing_library.tsx';
import { useApiClient } from './api.ts';

test('useApiClient', () => {
  suppressingConsoleOutput(() => {
    expect(() => {
      renderHook(() => useApiClient());
    }).toThrowError('ApiClientContext.Provider not found');
  });
});
