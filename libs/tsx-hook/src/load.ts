import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import type { LoadHookSync } from 'node:module';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'oxc-transform';

/** Compiles `.tsx` files with oxc and defers everything else to Node. */
export const load: LoadHookSync = (url, context, nextLoad) => {
  if (!url.startsWith('file:') || !url.endsWith('.tsx')) {
    return nextLoad(url, context);
  }
  const filename = fileURLToPath(url);
  const { code, map, errors } = transformSync(
    filename,
    readFileSync(filename, 'utf8'),
    { jsx: { runtime: 'automatic' }, sourcemap: true }
  );
  const [error] = errors;
  if (error) {
    throw new SyntaxError(`${filename}: ${error.message}`);
  }
  const sourceMap = Buffer.from(JSON.stringify(map)).toString('base64');
  return {
    format: 'module',
    source: `${code}\n//# sourceMappingURL=data:application/json;base64,${sourceMap}`,
    shortCircuit: true,
  };
};
