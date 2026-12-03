import { registerHooks } from 'node:module';
import { load } from './load.ts';

/**
 * Node strips types from `.ts` itself but cannot parse JSX, so compile `.tsx`
 * with oxc. Load with `node --import @votingworks/tsx-hook`.
 */
registerHooks({ load });
