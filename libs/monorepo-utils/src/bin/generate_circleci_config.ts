import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { generateAllConfigs } from '../circleci.ts';
import { getWorkspacePackageInfo } from '../pnpm.ts';

// The repo root is four levels up from `src/bin/`.
const workspaceRoot = join(import.meta.dirname, '..', '..', '..', '..');

const packageInfo = getWorkspacePackageInfo(workspaceRoot);
for (const [filePath, fileContents] of generateAllConfigs(packageInfo)) {
  process.stdout.write(`Writing CircleCI config to ${filePath}\n`);
  writeFileSync(filePath, fileContents);
}
