import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, expect, test } from 'vitest';

const execFileAsync = promisify(execFile);

const REGISTER_URL = pathToFileURL(join(import.meta.dirname, 'register.ts'));

// Inside the package so the compiled JSX can resolve `react/jsx-runtime`.
const dir = mkdtempSync(join(import.meta.dirname, '../.tmp-'));
afterAll(() => rmSync(dir, { recursive: true }));

function writeFixture(name: string, contents: string): string {
  const path = join(dir, name);
  writeFileSync(path, contents);
  return path;
}

function runWithHook(entry: string) {
  return execFileAsync(process.execPath, [
    '--import',
    REGISTER_URL.href,
    entry,
  ]);
}

test('runs tsx that imports tsx and ts modules', async () => {
  writeFixture(
    'greeting.ts',
    "export function greet(name: string): string {\n  return 'hello ' + name;\n}\n"
  );
  writeFixture(
    'greeting_view.tsx',
    "import { greet } from './greeting.ts';\n\nexport function GreetingView({ name }: { name: string }) {\n  return <p>{greet(name)}</p>;\n}\n"
  );
  const entry = writeFixture(
    'main.tsx',
    "import { GreetingView } from './greeting_view.tsx';\n\nconst element = GreetingView({ name: 'world' });\nconsole.log(JSON.stringify({ type: element.type, props: element.props }));\n"
  );

  const { stdout } = await runWithHook(entry);

  expect(JSON.parse(stdout)).toEqual({
    type: 'p',
    props: { children: 'hello world' },
  });
});

test('fails with the file name for invalid tsx', async () => {
  const entry = writeFixture('broken.tsx', 'export const element = <p>;\n');

  await expect(runWithHook(entry)).rejects.toMatchObject({
    stderr: expect.stringMatching(/SyntaxError: .*broken\.tsx/),
  });
});
