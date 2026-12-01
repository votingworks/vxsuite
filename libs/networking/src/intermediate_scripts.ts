import path from 'node:path';

/**
 * Returns the path to an intermediate shell script bundled with this package.
 * These scripts require elevated privileges and should be added to the sudoers
 * file on production machines.
 */
export function intermediateScript(
  script: 'avahi-publish-service' | 'avahi-browse' | 'is-online'
): string {
  return path.join(import.meta.dirname, '../intermediate-scripts', script);
}
