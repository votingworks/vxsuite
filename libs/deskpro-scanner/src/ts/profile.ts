import { join } from 'node:path';
import { PACKAGE_ROOT } from './package_root.ts';

/** The profile the backend loads: 200 dpi gray, with errors reported to the host (`ifError = 0`). */
export const VX_PROFILE_PATH = join(PACKAGE_ROOT, 'profiles/vx-gray200.ino');

/** {@link VX_PROFILE_PATH} with the back imprinter on; its text and counter are set per batch. */
export const VX_BACK_IMPRINT_PROFILE_PATH = join(
  PACKAGE_ROOT,
  'profiles/vx-gray200-back-imprint.ino'
);
