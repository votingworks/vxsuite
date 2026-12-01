import { expect } from 'vitest';
import { toMatchImageSnapshot } from 'jest-image-snapshot';
import { toMatchImage } from './jest_match_image.ts';
import { buildToMatchPdfSnapshot } from './jest_pdf_snapshot.ts';

export type { ToMatchImageOptions } from './jest_match_image.ts';
export type { ToMatchPdfSnapshotOptions } from './jest_pdf_snapshot.ts';

expect.extend({
  toMatchImage,
  toMatchImageSnapshot,
  toMatchPdfSnapshot: buildToMatchPdfSnapshot(expect),
});
