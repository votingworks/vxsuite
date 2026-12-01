// @coverage-exclude-file: used by other packages' vitest setup files
import { afterAll, beforeAll } from 'vitest';
import { clearTemporaryRootDir, setupTemporaryRootDir } from './tmpdir.ts';

beforeAll(setupTemporaryRootDir);
afterAll(clearTemporaryRootDir);
