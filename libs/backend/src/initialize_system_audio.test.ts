import { expect, test, vi } from 'vitest';
import { execFile } from './exec.ts';
import { initializeSystemAudio } from './initialize_system_audio.ts';

vi.mock(
  import('./exec.ts'),
  async (importActual): Promise<typeof import('./exec.ts')> => ({
    ...(await importActual()),
    execFile: vi.fn(),
  })
);

const execFileMock = vi.mocked(execFile);

test('sets system volume to 100%', async () => {
  execFileMock.mockResolvedValue({ stdout: '', stderr: '' });

  await initializeSystemAudio();

  expect(execFileMock).toHaveBeenCalledWith(
    'amixer',
    expect.arrayContaining(['sset', 'Master', '100%', 'unmute'])
  );
});
