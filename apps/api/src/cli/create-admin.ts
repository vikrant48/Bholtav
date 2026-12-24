// Staff bootstrap: `pnpm admin:create [--email E] [--name N] [--password-env VAR]`.
// Creates an admin account (email + password) or promotes an existing account to admin.
// Without arguments it prompts (the password is not echoed). For CI, pass the values with
// ADMIN_EMAIL, ADMIN_DISPLAY_NAME and ADMIN_PASSWORD (a password is never taken as a command-line
// argument, so it does not end up in shell history or process lists).
// Reads DATABASE_URL from the environment, or from `.env` in the working directory.
// Prints nothing secret. Two-step sign-in is set up at the first admin panel sign-in.
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { auditLogs, createDatabase, databaseEnvShape, eq, profiles, sql, users } from '@bholtav/db';
import {
  ADMIN_AUDIT_ACTIONS,
  displayNameSchema,
  emailSchema,
  passwordSchema,
} from '@bholtav/validation';
import { PasswordService } from '../auth/password.service.js';

function print(message: string): void {
  process.stdout.write(`${message}\n`);
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

/** Output stream that can hide what is typed (for the password prompt). */
class MutableOutput extends Writable {
  muted = false;
  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: () => void): void {
    if (!this.muted) process.stdout.write(chunk);
    callback();
  }
}

async function ask(question: string, hidden = false): Promise<string> {
  const output = new MutableOutput();
  const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
  try {
    // readline writes the prompt itself (in a terminal it redraws the line, which would erase a
    // prompt written separately); typing is hidden only after the prompt is out.
    const pending = rl.question(question);
    output.muted = hidden;
    const answer = await pending;
    if (hidden) process.stdout.write('\n');
    return answer;
  } finally {
    rl.close();
  }
}

function parsed<T>(schema: z.ZodType<T>, value: string, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) fail(`Invalid ${label}: ${result.error.issues[0]?.message ?? 'invalid'}`);
  return result.data;
}

if (existsSync('.env')) process.loadEnvFile('.env');

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    'password-env': { type: 'string' },
  },
});

const env = z.object({ DATABASE_URL: databaseEnvShape.DATABASE_URL }).safeParse(process.env);
if (!env.success) fail(`Invalid environment:\n${z.prettifyError(env.error)}`);

const interactive = process.stdin.isTTY;
const emailInput =
  values.email ?? process.env.ADMIN_EMAIL ?? (interactive ? await ask('Email: ') : '');
const email = parsed(emailSchema, emailInput.trim(), 'email');

const database = createDatabase({
  url: env.data.DATABASE_URL,
  applicationName: 'bholtav-admin-create',
});
const passwords = new PasswordService();

try {
  const [existing] = await database.primary
    .select({
      id: users.id,
      role: users.role,
      status: users.status,
      passwordHash: users.passwordHash,
    })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existing !== undefined && existing.status !== 'active') {
    fail(`This account cannot become an admin: its status is "${existing.status}".`);
  }

  let password: string | null = null;
  if (existing?.passwordHash === undefined || existing.passwordHash === null) {
    const passwordEnv = values['password-env'] ?? 'ADMIN_PASSWORD';
    const fromEnv = process.env[passwordEnv];
    let raw: string;
    if (fromEnv !== undefined && fromEnv !== '') {
      raw = fromEnv;
    } else if (interactive) {
      raw = await ask('Password (12-128 characters): ', true);
      if ((await ask('Repeat password: ', true)) !== raw) fail('The passwords do not match.');
    } else {
      fail(`A password is required: set ${passwordEnv}.`);
    }
    password = parsed(passwordSchema, raw, 'password');
  }

  let displayName: string | null = null;
  if (existing === undefined) {
    const nameInput =
      values.name ??
      process.env.ADMIN_DISPLAY_NAME ??
      (interactive ? await ask('Display name: ') : '');
    displayName = parsed(displayNameSchema, nameInput.trim(), 'display name');
  }

  const passwordHash = password === null ? null : await passwords.hash(password);

  const outcome = await database.primary.transaction(async (tx) => {
    const audit = async (userId: string, created: boolean, previousRole: string | null) => {
      await tx.insert(auditLogs).values({
        actorType: 'system',
        actorUserId: null,
        action: ADMIN_AUDIT_ACTIONS.StaffCreated,
        entityType: 'user',
        entityId: userId,
        metadata: { source: 'cli', created, previousRole, passwordSet: passwordHash !== null },
      });
    };
    if (existing === undefined) {
      const [created] = await tx
        .insert(users)
        .values({
          email,
          // The person running this command chose the address; there is no mailbox check.
          emailVerifiedAt: sql`now()`,
          passwordHash,
          role: 'admin',
        })
        .returning({ id: users.id });
      if (created === undefined) throw new Error('user insert returned no row');
      await tx.insert(profiles).values({ userId: created.id, displayName: displayName ?? email });
      await audit(created.id, true, null);
      return { userId: created.id, created: true, previousRole: null };
    }
    await tx
      .update(users)
      .set({
        role: 'admin',
        ...(passwordHash === null ? {} : { passwordHash }),
      })
      .where(eq(users.id, existing.id));
    await audit(existing.id, false, existing.role);
    return { userId: existing.id, created: false, previousRole: existing.role };
  });

  print(
    outcome.created
      ? `Created admin account ${outcome.userId}. Sign in to the admin panel to set up two-step sign-in.`
      : `Account ${outcome.userId} is now an admin (was "${String(outcome.previousRole)}").`,
  );
} finally {
  await database.close();
}
