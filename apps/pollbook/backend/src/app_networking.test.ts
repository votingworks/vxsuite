import { vi, expect, test, beforeEach } from 'vitest';
import { execFile } from '@votingworks/backend';
import { AvahiService } from '@votingworks/networking';
import { withApp } from '../test/app.ts';

vi.mock('@votingworks/networking', () => ({
  hasOnlineInterface: vi.fn().mockResolvedValue(false),
  AvahiService: {
    advertiseHttpService: vi.fn().mockReturnValue(undefined),
    stopAdvertisedService: vi.fn(),
    discoverHttpServices: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock(import('@votingworks/backend'));
const mockExecFileFn = vi.mocked(execFile);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
});

test('resetNetwork calls resetNetworkSetup and AvahiService methods', async () => {
  await withApp(async ({ localApiClient }) => {
    mockExecFileFn.mockResolvedValue({ stdout: '', stderr: '' });
    vi.mocked(AvahiService.advertiseHttpService).mockClear();
    const resetNetworkPromise = localApiClient.resetNetwork();
    await vi.waitFor(() => {
      expect(mockExecFileFn).toHaveBeenCalledWith('sudo', [
        expect.stringContaining('reset-network'),
      ]);
    });
    expect(AvahiService.stopAdvertisedService).toHaveBeenCalled();

    await vi.waitFor(() => {
      vi.advanceTimersByTime(5000);
      expect(AvahiService.advertiseHttpService).toHaveBeenCalled();
    });
    expect(await resetNetworkPromise).toEqual(true);
  });
});
