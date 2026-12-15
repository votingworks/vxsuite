import assert from 'node:assert';
import type { MigrationBuilder } from 'node-pg-migrate';

import { loadEnvVarsFromDotenvFiles } from '@votingworks/backend';

loadEnvVarsFromDotenvFiles();

function sliOrganizationId(): string {
  const envVar = process.env.ORG_ID_SLI;
  if (envVar) {
    return envVar;
  }
  assert(
    process.env.NODE_ENV !== 'production',
    'Env var ORG_ID_SLI required in production.'
  );
  return 'sli';
}

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    UPDATE jurisdictions
    SET state_code = 'SLI'
    WHERE organization_id = '${sliOrganizationId()}';
  `);
}
