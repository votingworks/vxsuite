import { join } from 'node:path';
import { PACKAGE_ROOT } from './package_root.ts';

/** The profile the backend loads: 200 dpi gray, with errors reported to the host (`ifError = 0`). */
export const VX_PROFILE_PATH = join(PACKAGE_ROOT, 'profiles/vx-gray200.ino');

/** {@link VX_PROFILE_PATH} with the back imprinter on; its text and counter are set per batch. */
export const VX_BACK_IMPRINT_PROFILE_PATH = join(
  PACKAGE_ROOT,
  'profiles/vx-gray200-back-imprint.ino'
);

/** A profile value: an atom copied verbatim (number or quoted string), or a tuple. */
export type ProfileValue = string | ProfileValue[];

/** Parses a profile file's `<schema>,(<profile>)` text into its top-level values. */
export function parseProfile(profile: string): ProfileValue[] {
  const text = profile.trim();
  let index = 0;
  function fail(problem: string): never {
    throw new Error(`Malformed DeskPro profile: ${problem} at ${index}`);
  }
  function values(close?: ')'): ProfileValue[] {
    const items: ProfileValue[] = [];
    while (text[index] !== close) {
      if (index >= text.length) fail('missing )');
      const start = index;
      items.push(value());
      if (text[index] === ',') index += 1;
      else if (index === start) fail(`unexpected ${text[index]}`);
    }
    return items;
  }
  function value(): ProfileValue {
    if (text[index] === '(') {
      index += 1;
      const items = values(')');
      index += 1;
      return items;
    }
    let end: number;
    if (text[index] === '"') {
      end = text.indexOf('"', index + 1) + 1;
      if (end === 0) fail('unterminated string');
    } else {
      end = text.slice(index).search(/[,)]|$/) + index;
    }
    const atom = text.slice(index, end);
    index = end;
    return atom;
  }
  return values();
}

/** The inverse of {@link parseProfile}. */
export function serializeProfile(values: readonly ProfileValue[]): string {
  function serialize(value: ProfileValue): string {
    return typeof value === 'string'
      ? value
      : `(${value.map(serialize).join(',')})`;
  }
  return values.map(serialize).join(',');
}

function tuple(value: ProfileValue | undefined, name: string): ProfileValue[] {
  if (!Array.isArray(value)) {
    throw new Error(`Malformed DeskPro profile: no ${name} tuple`);
  }
  return value;
}

const PROFILE = 1;
const PAPER = 7;
const SCANNER = 8;
/** Paper: the event that sends a sheet to the rear output tray ("Current Output to Rear at"). */
const PAPER_REAR_OUTPUT_TRIGGER = 16;
const REAR_OUTPUT_TRIGGER_DOUBLE_FEED = '17';
/** Scanner: what the scanner does on a double feed. */
const SCANNER_DOUBLE_FEED_REACTION = 1;
const DOUBLE_FEED_REACTION_IGNORE = '3';

/** Returns `profile` set to send double-fed sheets to the rear output tray and keep scanning. */
export function withDoubleFeedEjection(profile: string): string {
  const values = parseProfile(profile);
  const fields = tuple(values[PROFILE], 'profile');
  tuple(fields[PAPER], 'Paper')[PAPER_REAR_OUTPUT_TRIGGER] =
    REAR_OUTPUT_TRIGGER_DOUBLE_FEED;
  tuple(fields[SCANNER], 'Scanner')[SCANNER_DOUBLE_FEED_REACTION] =
    DOUBLE_FEED_REACTION_IGNORE;
  return serializeProfile(values);
}
