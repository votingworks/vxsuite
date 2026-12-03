import { Buffer } from 'node:buffer';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { LoadFnOutput, LoadHookContext, LoadHookSync } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, expect, test, vi } from 'vitest';
import { load } from './load.ts';

type NextLoad = Parameters<LoadHookSync>[2];

const dir = mkdtempSync(join(tmpdir(), 'tsx-hook-'));
afterAll(() => rmSync(dir, { recursive: true }));

const context: LoadHookContext = {
  conditions: ['node', 'import'],
  format: undefined,
  importAttributes: {},
};

function writeFixture(name: string, contents: string): string {
  const path = join(dir, name);
  writeFileSync(path, contents);
  return pathToFileURL(path).href;
}

function unexpectedNextLoad(): NextLoad {
  return vi.fn<NextLoad>(() => {
    throw new Error('unexpected nextLoad');
  });
}

test.each([
  writeFixture('plain.ts', 'export const x: number = 1;\n'),
  'https://example.com/app.tsx',
])('defers %s to the next hook', (url) => {
  const nextResult: LoadFnOutput = { format: 'module', source: 'export {};' };
  const nextLoad = vi.fn<NextLoad>(() => nextResult);

  expect(load(url, context, nextLoad)).toEqual(nextResult);
  expect(nextLoad).toHaveBeenCalledWith(url, context);
});

test('compiles tsx to a module with an inline source map', () => {
  const url = writeFixture(
    'app.tsx',
    "const name: string = 'world';\nexport const element = <p>hello {name}</p>;\n"
  );

  const result = load(url, context, unexpectedNextLoad());

  expect(result).toMatchObject({ format: 'module', shortCircuit: true });
  const source = String(result.source);
  expect(source).toContain('react/jsx-runtime');
  expect(source).not.toContain(': string');
  const [, encodedMap] =
    source.match(
      /\n\/\/# sourceMappingURL=data:application\/json;base64,(\S+)$/
    ) ?? [];
  expect(
    JSON.parse(Buffer.from(encodedMap ?? '', 'base64').toString())
  ).toMatchObject({ sources: [expect.stringContaining('app.tsx')] });
});

test('throws a SyntaxError naming the file for invalid tsx', () => {
  const url = writeFixture('broken.tsx', 'export const element = <p>;\n');

  expect(() => load(url, context, unexpectedNextLoad())).toThrow(
    expect.objectContaining({
      name: 'SyntaxError',
      message: expect.stringContaining('broken.tsx'),
    })
  );
});
