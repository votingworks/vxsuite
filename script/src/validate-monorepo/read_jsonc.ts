import { readFileSync } from 'node:fs';
import { parse, printParseErrorCode, type ParseError } from 'jsonc-parser';

/** Reads a JSON file that may contain comments and trailing commas. */
export function readJsonc(path: string): unknown {
  const errors: ParseError[] = [];
  const value: unknown = parse(readFileSync(path, 'utf8'), errors, {
    allowTrailingComma: true,
  });
  const [error] = errors;
  if (error) {
    throw new Error(
      `${path}: ${printParseErrorCode(error.error)} at offset ${error.offset}`
    );
  }
  return value;
}
