import { expect, test, vi } from 'vitest';
import { zipFile } from './zip.ts';

test('zipFile is deterministic across runs', async () => {
  const contents = {
    'file1.txt': 'file1 contents',
    'file2.txt': 'file2 contents',
  } as const;
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const zip1 = await zipFile(contents);
    vi.setSystemTime(Date.now() + 60_000);
    const zip2 = await zipFile(contents);
    expect(zip1).toEqual(zip2);
  } finally {
    vi.useRealTimers();
  }
});
