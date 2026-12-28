import fc from 'fast-check';
import { expect, test } from 'vitest';
import { BitReader } from './bit_reader.ts';
import { BitWriter } from './bit_writer.ts';
import { sizeof } from './utils.ts';

test('reads bits in little-endian order', () => {
  const reader = new BitReader(Uint8Array.of(0b11010000));
  expect(reader.readUint1()).toEqual(1);
  expect(reader.readUint1()).toEqual(1);
  expect(reader.readUint1()).toEqual(0);
  expect(reader.readUint1()).toEqual(1);
  expect(reader.readUint1()).toEqual(0);
  expect(reader.readUint1()).toEqual(0);
  expect(reader.readUint1()).toEqual(0);
  expect(reader.readUint1()).toEqual(0);
});

test('reads booleans as true iff the bit is set', () => {
  const reader = new BitReader(Uint8Array.of(0b10000000));
  expect(reader.readBoolean()).toEqual(true);
  expect(reader.readBoolean()).toEqual(false);
});

test('can read as long as there is data to read', () => {
  expect(new BitReader(Uint8Array.of()).canRead()).toEqual(false);

  const reader = new BitReader(Uint8Array.of(0));
  expect(reader.canRead()).toEqual(true);
  reader.readUint8();
  expect(reader.canRead()).toEqual(false);
});

test('cannot read past the end', () => {
  expect(() => {
    new BitReader(Uint8Array.of()).readUint1();
  }).toThrowError(
    'end of buffer reached: byteOffset=0 bitOffset=0 data.length=0'
  );
});

test('can read uints with various options', () => {
  const bits = new BitReader(Uint8Array.of(0xff, 0x0f));

  expect(bits.readUint({ max: 0x0f })).toEqual(0x0f);
  expect(bits.readUint({ size: 8 })).toEqual(0xf0);
  expect(bits.readUint({ size: 4 })).toEqual(0x0f);
});

test('cannot read a uint specifying both `max` and `size` options', () => {
  expect(() => {
    // @ts-expect-error - coerce TypeScript into allowing a bad `options` value
    const options: { max: number } = { max: 1, size: 2 };
    new BitReader(Uint8Array.of()).readUint(options);
  }).toThrowError("cannot specify both 'max' and 'size' options");
});

test('cannot read a uint with both `max` and `size` options undefined', () => {
  expect(() => {
    // @ts-expect-error - coerce TypeScript into allowing a bad `options` value
    const options: { max: number } = {};
    new BitReader(Uint8Array.of()).readUint(options);
  }).toThrowError();
});

test('can skip given bits', () => {
  const bits = new BitReader(Uint8Array.of(0b10101010));

  expect(bits.skipUint1(1, 0)).toEqual(true);
  expect(bits.skipUint1(1, 1)).toEqual(false);
  expect(bits.skipUint1(1, 0)).toEqual(true);
  expect(bits.skipUint1(0, 1)).toEqual(false);
  expect(bits.skipUint1(1, 0, 1, 0, 0)).toEqual(false);
});

test('can skip given bytes', () => {
  const bits = new BitReader(Uint8Array.of(1, 2, 3));

  expect(bits.skipUint8(1, 2)).toEqual(true);
  expect(bits.skipUint8(4)).toEqual(false);
  expect(bits.skipUint8(3)).toEqual(true);
  expect(bits.canRead()).toEqual(false);
});

test('can skip uints of arbitrary size', () => {
  const bits = new BitReader(Uint8Array.of(0b11001100));

  expect(bits.skipUint(0b11, { size: 2 })).toEqual(true);
  expect(bits.skipUint(0b11, { size: 2 })).toEqual(false);
  expect(bits.skipUint(0b0011, { size: 4 })).toEqual(true);
  expect(bits.skipUint(0b001, { size: 3 })).toEqual(false);
  expect(bits.skipUint([0b0, 0b0], { max: 1 })).toEqual(true);
});

test('cannot read a uint greater than `max`', () => {
  expect(() =>
    new BitReader(Uint8Array.of(0b11000000)).readUint({ max: 2 })
  ).toThrowError('overflow: 3 must not be greater than 2');
  expect(() =>
    new BitReader(Uint8Array.of(0xff)).readUint({ max: 200 })
  ).toThrowError('overflow: 255 must not be greater than 200');
});

test('cannot read a string longer than `maxLength`', () => {
  expect(() =>
    new BitReader(new Uint8Array(64).fill(0xff)).readString({ maxLength: 40 })
  ).toThrowError('overflow: 63 must not be greater than 40');
});

test('does not skip a uint greater than `max`', () => {
  const bits = new BitReader(Uint8Array.of(0b11000000));
  expect(bits.skipUint(2, { max: 2 })).toEqual(false);
  expect(bits.readUint({ size: 2 })).toEqual(3);
});

test('reads back exactly the uints a writer accepts for a given `max`', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 0xffff }),
      fc.integer({ min: 0, max: 0xffff }),
      fc.integer({ min: 0, max: 7 }),
      (max, value, offset) => {
        const size = sizeof(max);
        const number = value % 2 ** size;
        const data = new BitWriter()
          .writeUint(0, { size: offset })
          .writeUint(number, { size })
          .toUint8Array();
        const bits = new BitReader(data);
        bits.readUint({ size: offset });

        if (number <= max) {
          expect(bits.readUint({ max })).toEqual(number);
        } else {
          expect(() => bits.readUint({ max })).toThrowError('overflow');
        }
      }
    )
  );
});
