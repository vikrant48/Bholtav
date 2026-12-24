// Database tools: `node dist/cli.js <migrate | rollback [--steps N | --all] | status | seed | seed-categories | seed-moderation>`.
// Reads DATABASE_URL (and NODE_ENV) from the environment, or from `.env` in the working directory.
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { createDatabase } from './client.js';
import { databaseEnvShape } from './env.js';
import { Migrator } from './migrator.js';
import { seedDevelopmentData } from './seed.js';
import { type CategorySeedResult, seedCategories } from './seed-categories.js';
import { seedModeration } from './seed-moderation.js';

const USAGE =
  'Usage: db <migrate | rollback [--steps N | --all] [--yes] | status | seed | seed-categories | seed-moderation>';

/** CLI output goes to stdout; diagnostics go to stderr through `fail`. */
function print(message: string): void {
  process.stdout.write(`${message}\n`);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function categorySummary(result: CategorySeedResult): string {
  return `Category tree: ${String(result.topLevel)} categories with ${String(result.subCategories)} sub-categories (${String(result.inserted)} inserted, ${String(result.extended)} given new fields or options; existing categories are never overwritten).`;
}

if (existsSync('.env')) process.loadEnvFile('.env');

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    steps: { type: 'string' },
    all: { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
  },
});

const env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: databaseEnvShape.DATABASE_URL,
  })
  .safeParse(process.env);
if (!env.success) fail(`Invalid environment:\n${z.prettifyError(env.error)}`);
const { DATABASE_URL, NODE_ENV } = env.data;

const migrator = new Migrator(DATABASE_URL, {
  logger: { info: print },
});
const command = positionals[0];

try {
  switch (command) {
    case 'migrate': {
      const applied = await migrator.migrate();
      print(
        applied.length === 0
          ? 'Already up to date.'
          : `Applied ${String(applied.length)} migration(s).`,
      );
      break;
    }
    case 'rollback': {
      if (NODE_ENV === 'production' && !values.yes) {
        fail('Rolling back in production needs --yes (check the down migration first).');
      }
      if (values.all && values.steps !== undefined) fail(USAGE);
      const steps = values.steps === undefined ? 1 : Number(values.steps);
      const reverted = values.all ? await migrator.rollbackAll() : await migrator.rollback(steps);
      print(
        reverted.length === 0
          ? 'Nothing to roll back.'
          : `Rolled back ${String(reverted.length)} migration(s).`,
      );
      break;
    }
    case 'status': {
      for (const entry of await migrator.status()) {
        print(`${entry.appliedAt === null ? 'pending' : 'applied'}  ${entry.tag}`);
      }
      break;
    }
    case 'seed': {
      const database = createDatabase({ url: DATABASE_URL, applicationName: 'bholtav-seed' });
      try {
        if (NODE_ENV === 'production') fail('Refusing to seed development data in production.');
        const tree = await seedCategories(database.primary);
        print(categorySummary(tree));
        const moderation = await seedModeration(database.primary);
        print(
          `Banned terms: ${String(moderation.inserted)} of ${String(moderation.terms)} inserted.`,
        );
        const count = await seedDevelopmentData(database.primary, NODE_ENV);
        print(`Seeded ${String(count)} development accounts.`);
      } finally {
        await database.close();
      }
      break;
    }
    case 'seed-categories': {
      // Reference data: allowed in every environment.
      const database = createDatabase({ url: DATABASE_URL, applicationName: 'bholtav-seed' });
      try {
        print(categorySummary(await seedCategories(database.primary)));
      } finally {
        await database.close();
      }
      break;
    }
    case 'seed-moderation': {
      // Reference data (banned terms): allowed in every environment.
      const database = createDatabase({ url: DATABASE_URL, applicationName: 'bholtav-seed' });
      try {
        const result = await seedModeration(database.primary);
        print(
          `Banned terms: ${String(result.inserted)} of ${String(result.terms)} inserted (existing terms are never overwritten).`,
        );
      } finally {
        await database.close();
      }
      break;
    }
    default:
      fail(USAGE);
  }
} catch (error) {
  fail(error instanceof Error ? `db ${String(command)} failed: ${error.message}` : String(error));
}
