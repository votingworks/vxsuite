import { expect, test } from 'vitest';
import { ScanningSession, type ScannedPageAnalysis } from './scan.ts';

function analysisWithTopSlope(topSlope: number): ScannedPageAnalysis {
  return {
    topSlope,
    topError: 0,
    bottomSlope: 0,
    bottomError: 0,
    leftSlope: 0,
    leftError: 0,
    rightSlope: 0,
    rightError: 0,
    horizontalAlignmentError: 0,
    verticalAlignmentError: 0,
    averageError: 0,
  };
}

test('computes the median numerically', () => {
  const session = new ScanningSession();
  const topSlopes: Array<[number, number]> = [
    [10, -1],
    [9, -3],
  ];
  for (const [front, back] of topSlopes) {
    session.addSheetAnalysis([
      { path: 'front.png', analysis: analysisWithTopSlope(front) },
      { path: 'back.png', analysis: analysisWithTopSlope(back) },
    ]);
  }

  expect(session.toJSON().stats?.topSlope.median).toEqual(4);
});
