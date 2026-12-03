import { expect, test } from 'vitest';
import {
  isBackImprinterCartridgeDetected,
  parseScannerInfo,
} from './scanner_info.ts';

function scannerInfo(inkBack: string): string {
  return `(("Scanner","Serial Number","","Ink Imprinter Front","Ink Imprinter Back","Firmware ControlApp"),("DeskPro 611","0000X00","","N/A","${inkBack}","1.0.1347 [ScamaxUSB3_Ctrl: 1347 / c57137e866fd / Aug 31 2026 - 16:47:40]"))`;
}

test('parses labels and values', () => {
  const info = parseScannerInfo(scannerInfo('100 %'))!;
  expect(info.get('Scanner')).toEqual('DeskPro 611');
  expect(info.get('Ink Imprinter Back')).toEqual('100 %');
  expect(info.get('Firmware ControlApp')).toEqual(
    '1.0.1347 [ScamaxUSB3_Ctrl: 1347 / c57137e866fd / Aug 31 2026 - 16:47:40]'
  );
});

test.each([
  ['("a","b")', 'one tuple'],
  ['(("a","b"),("1"))', 'mismatched tuples'],
  ['(("a"),("1"),("2"))', 'three tuples'],
  ['(("a"),("1))', 'an unterminated string'],
  ['"a"', 'a string outside any tuple'],
  ['', 'an empty string'],
])('does not recognize %s (%s)', (info) => {
  expect(parseScannerInfo(info)).toBeUndefined();
});

test.each([
  ['100 %', true],
  ['0 %', true],
  ['N/A', false],
])('back ink %s means a cartridge detected: %s', (inkBack, detected) => {
  expect(
    isBackImprinterCartridgeDetected(parseScannerInfo(scannerInfo(inkBack))!)
  ).toEqual(detected);
});

test('no back ink entry means no cartridge detected', () => {
  expect(
    isBackImprinterCartridgeDetected(new Map([['Scanner', 'DeskPro 611']]))
  ).toEqual(false);
});
