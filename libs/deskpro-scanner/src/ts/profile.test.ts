import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { VX_BACK_IMPRINT_PROFILE_PATH, VX_PROFILE_PATH } from './profile.ts';

type Value = string | Value[];

function parseTuple(text: string): Value[] {
  let index = 0;
  function value(): Value {
    if (text[index] === '(') {
      index += 1;
      const items: Value[] = [];
      while (text[index] !== ')') {
        items.push(value());
        if (text[index] === ',') index += 1;
      }
      index += 1;
      return items;
    }
    const end =
      text[index] === '"'
        ? text.indexOf('"', index + 1) + 1
        : text.slice(index).search(/[,)]/) + index;
    const atom = text.slice(index, end);
    index = end;
    return atom;
  }
  return value() as Value[];
}

test('the shipped profile reports errors to the host', () => {
  const [schema, profile] = parseTuple(
    `(${readFileSync(VX_PROFILE_PATH, 'utf8').trim()})`
  ) as [string, Value[]];
  expect(schema).toEqual('210');
  expect(profile[0]).toEqual('"vx-gray200"');
  const interfacing = profile[11] as Value[];
  expect(interfacing[2]).toEqual('0');
});

test('the shipped profile reads no barcodes or patch codes', () => {
  const [, profile] = parseTuple(
    `(${readFileSync(VX_PROFILE_PATH, 'utf8').trim()})`
  ) as [string, Value[]];
  const scanner = profile[8] as Value[];
  const BARCODE_READ_ON = 43;
  const BARCODE_2D_READ_ON = 85;
  const TRACKS_PATCH_INPUT = 34;
  expect(scanner[BARCODE_READ_ON]).toEqual('0');
  expect(scanner[BARCODE_2D_READ_ON]).toEqual('0');
  expect(scanner[TRACKS_PATCH_INPUT]).toEqual('0');
});

test('the back imprint profile differs only in turning on the back imprinter', () => {
  const [, profile] = parseTuple(
    `(${readFileSync(VX_PROFILE_PATH, 'utf8').trim()})`
  ) as [string, Value[]];
  const [, imprintProfile] = parseTuple(
    `(${readFileSync(VX_BACK_IMPRINT_PROFILE_PATH, 'utf8').trim()})`
  ) as [string, Value[]];
  const ANNOTATIONS = 10;
  function backImprinter(p: Value[]) {
    return ((p[ANNOTATIONS] as Value[])[0] as Value[])[1] as Value[];
  }

  expect(backImprinter(profile)[0]).toEqual('0');
  expect(backImprinter(imprintProfile)[0]).toEqual('1');
  backImprinter(imprintProfile)[0] = '0';
  expect(imprintProfile).toEqual(profile);
});
