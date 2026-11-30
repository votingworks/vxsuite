import { test } from 'vitest';
import { writeImageData } from '@votingworks/image-utils';
import { vxFamousNamesFixtures } from '@votingworks/hmpb/fixtures';
import { join } from 'node:path';
import assert from 'node:assert';
import { makeTemporaryDirectory } from '@votingworks/fixtures';
import { pdfToPageImages } from '../test/helpers/interpretation.js';
import { writeImageDataToPng } from '../src/bubble-ballot-ts/index.js';
import { benchmarkRegressionTest } from './benchmarking.js';

const { blankBallotPath } = vxFamousNamesFixtures;

test('writeImageData (Canvas) vs writeImageToPng (Rust)', async () => {
  const image = await pdfToPageImages(blankBallotPath).first();
  assert(image);

  // eslint-disable-next-line no-console
  console.log(`Image size: ${image.width}x${image.height}`);

  const tmpPath = makeTemporaryDirectory();

  await benchmarkRegressionTest({
    label: 'writeImageData (Canvas)',
    func: async () => {
      await writeImageData(join(tmpPath, 'canvas.png'), image);
    },
    runs: 50,
  });

  await benchmarkRegressionTest({
    label: 'writeImageToPng (Rust)',
    func: async () => {
      await writeImageDataToPng(join(tmpPath, 'rust.png'), image);
    },
    runs: 50,
  });
});
