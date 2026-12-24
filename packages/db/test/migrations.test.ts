import { cpSync, mkdtempSync, rmSync, unlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_MIGRATIONS_DIR,
  loadMigrations,
  MIGRATIONS_TABLE,
  Migrator,
} from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';
import { queryOnce, snapshotCatalog, type CatalogSnapshot } from './support/catalog.js';

const ALL_TAGS = loadMigrations().map((migration) => migration.tag);

/**
 * Tests that create a database and run whole migration cycles (see `hookTimeout` in
 * vitest.config.ts): far over the default 30 s when every workspace tests at once.
 */
const MIGRATION_CYCLE_TIMEOUT_MS = 180_000;

describe('migration files', () => {
  it('pairs every migration in the journal with a non-empty down migration', () => {
    const migrations = loadMigrations();
    expect(migrations.length).toBeGreaterThanOrEqual(3);
    for (const migration of migrations) {
      expect(migration.upSql.trim(), migration.tag).not.toBe('');
      expect(migration.downSql.trim(), migration.tag).not.toBe('');
    }
  });

  it('refuses a migration without a down file', () => {
    const dir = copyMigrations();
    try {
      unlinkSync(join(dir, `${ALL_TAGS[1] ?? ''}.down.sql`));
      expect(() => loadMigrations(dir)).toThrow(/has no down migration/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ignores line-ending differences in checksums', () => {
    const dir = copyMigrations();
    try {
      const tag = ALL_TAGS[0] ?? '';
      const path = join(dir, `${tag}.sql`);
      writeFileSync(path, readFileSync(path, 'utf8').replace(/\n/g, '\r\n'));
      expect(loadMigrations(dir)[0]?.checksum).toBe(loadMigrations()[0]?.checksum);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('migrations on a fresh database', { timeout: MIGRATION_CYCLE_TIMEOUT_MS }, () => {
  let database: TestDatabase;
  let migrator: Migrator;
  let empty: CatalogSnapshot;
  let migrated: CatalogSnapshot;

  beforeAll(async () => {
    database = await createTestDatabase();
    migrator = new Migrator(database.url);
    // status() creates only the bookkeeping table: this is the "nothing applied" baseline.
    await migrator.status();
    empty = await snapshotCatalog(database.url);
  });

  afterAll(async () => {
    await database.drop();
  });

  it('applies every migration in order', async () => {
    expect(await migrator.migrate()).toEqual(ALL_TAGS);
    expect((await migrator.status()).every((entry) => entry.appliedAt !== null)).toBe(true);
    migrated = await snapshotCatalog(database.url);
    expect(migrated.relations).toEqual(
      expect.arrayContaining([
        'public.users (r)',
        'public.profiles (r)',
        'public.devices (r)',
        'public.refresh_tokens (r)',
        'public.audit_logs (p)',
        'public.audit_logs_default (r)',
        'public.idempotency_keys (r)',
        'public.outbox_events (r)',
        'public.favorites (r)',
        'public.saved_searches (r)',
        'public.saved_search_matches (r)',
        'public.recently_viewed (r)',
        'public.notifications (p)',
        'public.notifications_default (r)',
        'public.conversations (r)',
        'public.messages (p)',
        'public.messages_default (r)',
        'public.marketplace_settings (r)',
        'public.negotiations (r)',
        'public.offers (r)',
        'public.reservations (r)',
        'public.reviews (r)',
        'public.user_trust (r)',
        'public.moderation_settings (r)',
        'public.banned_terms (r)',
        'public.moderation_cases (r)',
        'public.reports (r)',
        'public.user_blocks (r)',
        'public.staff_mfa (r)',
        'public.staff_recovery_codes (r)',
      ]),
    );
    expect(migrated.extensions).toEqual(expect.arrayContaining(['citext', 'postgis']));
  });

  it('is a no-op when everything is applied', async () => {
    expect(await migrator.migrate()).toEqual([]);
  });

  it('rolls back one migration at a time and re-applies to the identical schema', async () => {
    for (let step = 1; step <= ALL_TAGS.length; step += 1) {
      expect(await migrator.rollback(1)).toEqual([ALL_TAGS[ALL_TAGS.length - step]]);
    }
    expect(await snapshotCatalog(database.url)).toEqual(empty);
    expect(await migrator.migrate()).toEqual(ALL_TAGS);
    expect(await snapshotCatalog(database.url)).toEqual(migrated);
  });

  it('rolls everything back cleanly, leaving only the bookkeeping table', async () => {
    expect(await migrator.rollbackAll()).toEqual([...ALL_TAGS].reverse());
    const after = await snapshotCatalog(database.url);
    expect(after).toEqual(empty);
    expect(after.relations).toEqual([
      `public.${MIGRATIONS_TABLE} (r)`,
      `public.${MIGRATIONS_TABLE}_pkey (i)`,
    ]);
    expect(after.extensions).toEqual(['plpgsql']);
    expect(await migrator.rollbackAll()).toEqual([]);
  });

  it('re-applies after a full rollback', async () => {
    expect(await migrator.migrate()).toEqual(ALL_TAGS);
    expect(await snapshotCatalog(database.url)).toEqual(migrated);
  });

  it('rejects invalid rollback step counts', async () => {
    await expect(migrator.rollback(0)).rejects.toThrow(RangeError);
    await expect(migrator.rollback(1.5)).rejects.toThrow(RangeError);
  });
});

describe('extensions that existed before the migrations', () => {
  it(
    'are left installed by a full rollback',
    async () => {
      const database = await createTestDatabase();
      try {
        await queryOnce(database.url, 'CREATE EXTENSION citext');
        const migrator = new Migrator(database.url);
        await migrator.migrate();
        await migrator.rollbackAll();
        const extensions = (await snapshotCatalog(database.url)).extensions;
        expect(extensions).toContain('citext');
        expect(extensions).not.toContain('postgis');
      } finally {
        await database.drop();
      }
    },
    MIGRATION_CYCLE_TIMEOUT_MS,
  );
});

describe('migrator safety', { timeout: MIGRATION_CYCLE_TIMEOUT_MS }, () => {
  it('refuses to run when an applied migration was edited', async () => {
    const database = await createTestDatabase();
    const dir = copyMigrations();
    try {
      await new Migrator(database.url, { dir }).migrate();
      const path = join(dir, `${ALL_TAGS[0] ?? ''}.sql`);
      writeFileSync(path, `${readFileSync(path, 'utf8')}\n-- edited\n`);
      await expect(new Migrator(database.url, { dir }).migrate()).rejects.toThrow(
        /was changed after it was applied/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await database.drop();
    }
  });

  it('refuses to run when the database has a migration the files do not', async () => {
    const database = await createTestDatabase();
    try {
      const migrator = new Migrator(database.url);
      await migrator.migrate();
      await queryOnce(
        database.url,
        `INSERT INTO ${MIGRATIONS_TABLE} (tag, checksum) VALUES ('9999_from_the_future', 'x')`,
      );
      await expect(migrator.status()).rejects.toThrow(/does not match the migration files/);
    } finally {
      await database.drop();
    }
  });

  it('rolls back a failing migration completely and records nothing', async () => {
    const database = await createTestDatabase();
    const dir = copyMigrations();
    try {
      addMigration(
        dir,
        '0099_broken',
        'CREATE TABLE half_done (id int);\nSELECT 1 / 0;',
        'DROP TABLE half_done;',
      );
      const migrator = new Migrator(database.url, { dir });
      await expect(migrator.migrate()).rejects.toThrow(/division by zero/);
      const status = await migrator.status();
      expect(status.filter((entry) => entry.appliedAt !== null).map((entry) => entry.tag)).toEqual(
        ALL_TAGS,
      );
      const rows = await queryOnce<{ table: string | null }>(
        database.url,
        `SELECT to_regclass('half_done')::text AS table`,
      );
      expect(rows[0]?.table).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await database.drop();
    }
  });

  it('lets concurrent migrators apply each migration exactly once', async () => {
    const database = await createTestDatabase();
    try {
      const results = await Promise.all([
        new Migrator(database.url).migrate(),
        new Migrator(database.url).migrate(),
        new Migrator(database.url).migrate(),
      ]);
      expect(results.flat().sort()).toEqual([...ALL_TAGS].sort());
      const rows = await queryOnce<{ count: string }>(
        database.url,
        `SELECT count(*) FROM ${MIGRATIONS_TABLE}`,
      );
      expect(Number(rows[0]?.count)).toBe(ALL_TAGS.length);
    } finally {
      await database.drop();
    }
  });

  it('runs a migration marked no-transaction outside a transaction', async () => {
    const database = await createTestDatabase();
    const dir = copyMigrations();
    try {
      addMigration(
        dir,
        '0099_concurrent_index',
        '-- migrate:no-transaction\nCREATE INDEX CONCURRENTLY outbox_events_created_at_idx ON outbox_events (created_at);',
        '-- migrate:no-transaction\nDROP INDEX CONCURRENTLY outbox_events_created_at_idx;',
      );
      const migrator = new Migrator(database.url, { dir });
      await migrator.migrate();
      expect((await snapshotCatalog(database.url)).relations).toContain(
        'public.outbox_events_created_at_idx (i)',
      );
      expect(await migrator.rollback(1)).toEqual(['0099_concurrent_index']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await database.drop();
    }
  });
});

function copyMigrations(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bholtav-migrations-'));
  cpSync(DEFAULT_MIGRATIONS_DIR, dir, { recursive: true });
  return dir;
}

function addMigration(dir: string, tag: string, up: string, down: string): void {
  const journalPath = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
    entries: { idx: number; tag: string }[];
  };
  journal.entries.push({ idx: journal.entries.length, tag });
  writeFileSync(journalPath, JSON.stringify(journal));
  writeFileSync(join(dir, `${tag}.sql`), up);
  writeFileSync(join(dir, `${tag}.down.sql`), down);
}
