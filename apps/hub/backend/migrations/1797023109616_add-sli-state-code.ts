import type { MigrationBuilder } from 'node-pg-migrate';

export function up(pgm: MigrationBuilder): void {
  // All pending migrations run together in a single transaction by default.
  // Breaking out of the transaction commits 'SLI' before the next migration's
  // UPDATE uses it.
  pgm.noTransaction();
  pgm.addTypeValue('state_code', 'SLI');
}
