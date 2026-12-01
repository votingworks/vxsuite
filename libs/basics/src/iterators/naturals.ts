import { integers } from './integers.ts';
import type { IteratorPlus } from './types.ts';

/**
 * Builds an infinite generator starting at 1 yielding successive integers.
 */
export function naturals(): IteratorPlus<number> {
  return integers({ from: 1 });
}
