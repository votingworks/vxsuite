import { describe, expect, test, vi } from 'vitest';
import { useAudioEnabledByUser } from '@votingworks/ui';
import { mockUseAudioControls } from '@votingworks/test-utils';
import { deferred, sleep } from '@votingworks/basics';
import { renderHook } from '../test/react_testing_library.tsx';
import { ApiProvider } from './api_provider.tsx';
import {
  type ApiMock,
  createApiMock,
} from '../test/helpers/mock_api_client.tsx';
import * as api from './api.ts';

const mockAudioControls = mockUseAudioControls(vi.fn);
vi.mock('@votingworks/ui', async () => ({
  ...(await vi.importActual('@votingworks/ui')),
  useAudioControls: () => mockAudioControls,
  useAudioEnabledByUser: vi.fn(),
}));

const mockUseAudioEnabled = vi.mocked(useAudioEnabledByUser);

describe('playSound', () => {
  test('mutes TTS audio while server sound is playing', async () => {
    const mockClient = createApiMock();
    mockClient.expectGetConfig();
    const wrapper = testHookWrapper(mockClient);
    mockUseAudioEnabled.mockReturnValue(true);

    const { result } = renderHook(api.playSound.useMutation, { wrapper });
    expect(mockAudioControls.setIsEnabledByUser).not.toHaveBeenCalled();

    const deferredPlay = mockPlaySound(mockClient);

    const deferredMutate = result.current.mutateAsync({ name: 'success' });
    await sleep(0); // Wait for mutation to run in next tick.
    expect(mockAudioControls.setIsEnabledByUser).toHaveBeenLastCalledWith(
      false
    );

    deferredPlay.resolve();
    await deferredMutate;
    expect(mockAudioControls.setIsEnabledByUser).toHaveBeenLastCalledWith(true);
  });

  test('does NOT unmute TTS audio if already muted by the voter', async () => {
    const mockClient = createApiMock();
    mockClient.expectGetConfig();
    const wrapper = testHookWrapper(mockClient);
    mockUseAudioEnabled.mockReturnValue(false);

    const { result } = renderHook(api.playSound.useMutation, { wrapper });
    expect(mockAudioControls.setIsEnabledByUser).not.toHaveBeenCalled();

    const deferredPlay = mockPlaySound(mockClient);

    const deferredMutate = result.current.mutateAsync({ name: 'success' });
    await sleep(0); // Wait for mutation to run in next tick.
    expect(mockAudioControls.setIsEnabledByUser).toHaveBeenLastCalledWith(
      false
    );

    deferredPlay.resolve();
    await deferredMutate;
    expect(mockAudioControls.setIsEnabledByUser).toHaveBeenLastCalledWith(
      false
    );
  });

  function mockPlaySound(client: ApiMock) {
    const deferredPlay = deferred<void>();
    client.mockApiClient.playSound
      .expectCallWith({ name: 'success' })
      .returns(deferredPlay.promise);

    return deferredPlay;
  }
});

function testHookWrapper(client: ApiMock) {
  return function TestHookWrapper(props: { children: React.ReactNode }) {
    return <ApiProvider {...props} apiClient={client.mockApiClient} noAudio />;
  };
}
