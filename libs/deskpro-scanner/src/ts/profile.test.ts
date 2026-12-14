import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import {
  parseProfile,
  type ProfileValue,
  serializeProfile,
  VX_BACK_IMPRINT_PROFILE_PATH,
  VX_PROFILE_PATH,
  withDoubleFeedEjection,
} from './profile.ts';

const PROFILES = [VX_PROFILE_PATH, VX_BACK_IMPRINT_PROFILE_PATH];
const PAPER = 7;
const SCANNER = 8;
const REAR_OUTPUT_TRIGGER = 16;
const DOUBLE_FEED_REACTION = 1;

function readProfile(path: string): string {
  return readFileSync(path, 'utf8');
}

/** The profile tuple of `text`, after its schema number. */
function profileFields(text: string): ProfileValue[] {
  return parseProfile(text)[1] as ProfileValue[];
}

function field(
  fields: ProfileValue[],
  tupleIndex: number,
  index: number
): ProfileValue | undefined {
  return (fields[tupleIndex] as ProfileValue[])[index];
}

test('the shipped profile reports errors to the host', () => {
  const [schema, profile] = parseProfile(readProfile(VX_PROFILE_PATH));
  expect(schema).toEqual('210');
  const fields = profile as ProfileValue[];
  expect(fields[0]).toEqual('"vx-gray200"');
  const INTERFACING = 11;
  expect(field(fields, INTERFACING, 2)).toEqual('0');
});

test('the shipped profile reads no barcodes or patch codes', () => {
  const fields = profileFields(readProfile(VX_PROFILE_PATH));
  const BARCODE_READ_ON = 43;
  const BARCODE_2D_READ_ON = 85;
  const TRACKS_PATCH_INPUT = 34;
  expect(field(fields, SCANNER, BARCODE_READ_ON)).toEqual('0');
  expect(field(fields, SCANNER, BARCODE_2D_READ_ON)).toEqual('0');
  expect(field(fields, SCANNER, TRACKS_PATCH_INPUT)).toEqual('0');
});

test('the back imprint profile differs only in turning on the back imprinter', () => {
  const profile = profileFields(readProfile(VX_PROFILE_PATH));
  const imprintProfile = profileFields(
    readProfile(VX_BACK_IMPRINT_PROFILE_PATH)
  );
  const ANNOTATIONS = 10;
  function backImprinter(p: ProfileValue[]) {
    return (
      (p[ANNOTATIONS] as ProfileValue[])[0] as ProfileValue[]
    )[1] as ProfileValue[];
  }

  expect(backImprinter(profile)[0]).toEqual('0');
  expect(backImprinter(imprintProfile)[0]).toEqual('1');
  backImprinter(imprintProfile)[0] = '0';
  expect(imprintProfile).toEqual(profile);
});

test.each(PROFILES.map((path) => [basename(path), path]))(
  '%s survives a parse and serialize unchanged',
  (_, path) => {
    const text = readProfile(path);
    expect(serializeProfile(parseProfile(text))).toEqual(text.trim());
  }
);

test.each(PROFILES.map((path) => [basename(path), path]))(
  '%s transfers double-fed sheets to the host and keeps them out of the rear tray',
  (_, path) => {
    const fields = profileFields(readProfile(path));
    expect(field(fields, SCANNER, DOUBLE_FEED_REACTION)).toEqual('0');
    expect(field(fields, PAPER, REAR_OUTPUT_TRIGGER)).toEqual('0');
  }
);

test('ejecting double feeds sends them to the rear output tray and ignores them', () => {
  const original = profileFields(readProfile(VX_PROFILE_PATH));
  const ejecting = profileFields(
    withDoubleFeedEjection(readProfile(VX_PROFILE_PATH))
  );
  expect(field(ejecting, PAPER, REAR_OUTPUT_TRIGGER)).toEqual('17');
  expect(field(ejecting, SCANNER, DOUBLE_FEED_REACTION)).toEqual('3');

  (ejecting[PAPER] as ProfileValue[])[REAR_OUTPUT_TRIGGER] = '0';
  (ejecting[SCANNER] as ProfileValue[])[DOUBLE_FEED_REACTION] = '0';
  expect(ejecting).toEqual(original);
});

test.each([
  ['an unclosed tuple', '210,(1,2', 'missing ) at 8'],
  ['an unterminated string', '210,("vx', 'unterminated string at 5'],
  ['a stray )', '210,1)', 'unexpected ) at 5'],
])('rejects a profile with %s', (_, text, problem) => {
  expect(() => parseProfile(text)).toThrow(
    `Malformed DeskPro profile: ${problem}`
  );
});

test('rejects ejecting double feeds in a profile without the expected tuples', () => {
  expect(() => withDoubleFeedEjection('210')).toThrow(
    'Malformed DeskPro profile: no profile tuple'
  );
  expect(() => withDoubleFeedEjection('210,(1)')).toThrow(
    'Malformed DeskPro profile: no Paper tuple'
  );
  expect(() => withDoubleFeedEjection('210,(1,2,3,4,5,6,7,(8))')).toThrow(
    'Malformed DeskPro profile: no Scanner tuple'
  );
});
