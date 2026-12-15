import type { BaseLogger } from '@votingworks/logging';
import { randomUUID as uuid } from 'node:crypto';
import { Db } from '../src/db/db.ts';
import { Store } from '../src/store.ts';

export class TestStore {
  private readonly schemaName: string;
  private readonly db: Db;
  private readonly store: Store;
  private tablesToReset?: string[];

  private readonly logger: BaseLogger;

  constructor(logger: BaseLogger) {
    this.logger = logger;

    this.schemaName = `test_${uuid().replaceAll('-', '_')}`;
    this.db = new Db(this.logger, {
      defaultSchemaName: this.schemaName,
    });
    this.store = new Store(this.db);
  }

  getStore(): Store {
    return this.store;
  }

  /** Migrates the schema on first call and empties every table after that. */
  async init(): Promise<void> {
    await this.db.withClient(async (client) => {
      if (this.tablesToReset) {
        await client.query(
          `truncate ${this.tablesToReset.join(', ')} restart identity cascade;`
        );
        return;
      }

      await client.query(`drop schema if exists ${this.schemaName} cascade;`);
      await client.runMigrations({ noLock: true, schemaName: this.schemaName });
      const result = await client.query(
        `select tablename from pg_tables where schemaname = $1 and tablename != 'pgmigrations'`,
        this.schemaName
      );
      this.tablesToReset = result.rows.map(
        (row: { tablename: string }) => `${this.schemaName}.${row.tablename}`
      );
    });
  }

  async cleanUp(): Promise<void> {
    await this.db.withClient(async (client) => {
      await client.query(`drop schema if exists ${this.schemaName} cascade;`);
    });
    await this.db.close();
  }
}
