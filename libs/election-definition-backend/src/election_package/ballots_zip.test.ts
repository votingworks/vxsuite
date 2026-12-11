import { expect, test } from 'vitest';
import { ballotsZipFileName, isBallotsZipFileName } from './ballots_zip.ts';

test('ballotsZipFileName', () => {
  expect(ballotsZipFileName('official', 'abc1234')).toEqual(
    'official-ballots-abc1234.zip'
  );
  expect(ballotsZipFileName('test', 'abc1234')).toEqual(
    'test-ballots-abc1234.zip'
  );
  expect(ballotsZipFileName('sample', 'abc1234')).toEqual(
    'sample-ballots-abc1234.zip'
  );
});

test('isBallotsZipFileName', () => {
  expect(isBallotsZipFileName('official-ballots-abc1234.zip')).toEqual(true);
  expect(isBallotsZipFileName('test-ballots-abc1234.zip')).toEqual(true);
  expect(isBallotsZipFileName('sample-ballots-abc1234.zip')).toEqual(true);
  expect(isBallotsZipFileName('test-ballots-abc1234 (1).zip')).toEqual(true);

  expect(isBallotsZipFileName('election-package-abc1234.zip')).toEqual(false);
  expect(isBallotsZipFileName('my-test-ballots-abc1234.zip')).toEqual(false);
  expect(isBallotsZipFileName('test-ballots-abc1234.pdf')).toEqual(false);
  expect(isBallotsZipFileName('test-decks-abc1234.zip')).toEqual(false);
});
