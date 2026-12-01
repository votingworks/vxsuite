import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'oxc-transform';

/**
 * Node strips types from `.ts` itself but cannot parse JSX, so compile `.tsx`
 * with oxc. Load with `node --import @votingworks/tsx-hook`.
 */
registerHooks({
  load(url, context, nextLoad) {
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
  },
});
