import { expect, test } from 'vitest';
import { MAX_IMAGE_FILE_BYTES } from './image_files.ts';

test('MAX_IMAGE_FILE_BYTES is 5 MB', () => {
  expect(MAX_IMAGE_FILE_BYTES).toEqual(5_000_000);
});
