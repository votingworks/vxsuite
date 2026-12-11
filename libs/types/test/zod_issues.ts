import { assert } from '@votingworks/basics';
import { z } from 'zod/v4';

interface ZodIssueSummary {
  readonly path: PropertyKey[];
  readonly message: string;
}

/** Returns the path and message of each issue in a Zod error. */
export function issueMessages(error: Error): ZodIssueSummary[] {
  assert(error instanceof z.ZodError);
  return error.issues.map(({ path, message }) => ({ path, message }));
}

/** Returns the path of each issue in a Zod error. */
export function issuePaths(error: Error): Array<PropertyKey[]> {
  assert(error instanceof z.ZodError);
  return error.issues.map(({ path }) => path);
}
