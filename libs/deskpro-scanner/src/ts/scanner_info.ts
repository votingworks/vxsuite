import { iter } from '@votingworks/basics';

/** Reads `getScannerInfo`'s `(labels, values)` tuples into a map from label to value, if it has that shape. */
export function parseScannerInfo(
  info: string
): Map<string, string> | undefined {
  const tuples: Array<string[]> = [];
  let depth = 0;
  for (let index = 0; index < info.length; index += 1) {
    const char = info[index];
    if (char === '(') {
      depth += 1;
      if (depth === 2) tuples.push([]);
    } else if (char === ')') {
      depth -= 1;
    } else if (char === '"') {
      const end = info.indexOf('"', index + 1);
      if (end === -1 || depth !== 2) break;
      tuples[tuples.length - 1]?.push(info.slice(index + 1, end));
      index = end;
    }
  }
  const [labels, values] = tuples;
  if (
    tuples.length !== 2 ||
    !labels ||
    !values ||
    labels.length !== values.length
  ) {
    return undefined;
  }
  return new Map(iter(labels).zip(values));
}

/** Whether the scanner reports a back imprinter ink level, which it does only with a cartridge in. */
export function isBackImprinterCartridgeDetected(
  info: Map<string, string>
): boolean {
  const inkLevel = info.get('Ink Imprinter Back');
  return inkLevel !== undefined && inkLevel !== 'N/A';
}
