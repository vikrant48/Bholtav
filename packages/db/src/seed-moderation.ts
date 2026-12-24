import { MAX_BANNED_TERM_LENGTH, normalizeForModeration } from '@bholtav/validation';
import { BANNED_TERMS, type SeedBannedTerm } from './banned-terms-data.js';
import type { Db } from './client.js';
import { bannedTerms, moderationSettings } from './schema/moderation.js';

export interface ModerationSeedResult {
  /** Banned terms in the seed list. */
  readonly terms: number;
  /** Terms that did not exist yet and were inserted. */
  readonly inserted: number;
}

function prepared(terms: readonly SeedBannedTerm[]) {
  const seen = new Map<string, string>();
  return terms.map((entry) => {
    const term = entry.term.trim();
    const normalized = normalizeForModeration(term);
    if (normalized.length === 0 || normalized.length > MAX_BANNED_TERM_LENGTH) {
      throw new Error(`Banned term "${entry.term}" is empty or too long once normalized`);
    }
    const previous = seen.get(normalized);
    if (previous !== undefined) {
      throw new Error(`Banned terms "${previous}" and "${term}" normalize to the same text`);
    }
    seen.set(normalized, term);
    return { term, normalized, severity: entry.severity, category: entry.category };
  });
}

/**
 * Inserts the banned terms of src/banned-terms-data.ts that are missing and makes sure the
 * moderation settings row exists. INSERT-ONLY (Step 20): a term that exists (matched by normalized
 * text) is never changed, so the severity, category and `active` an admin set survive. Reference
 * data: safe in every environment and idempotent. Checks the whole list first, before writing
 * anything.
 */
export async function seedModeration(
  db: Db,
  terms: readonly SeedBannedTerm[] = BANNED_TERMS,
): Promise<ModerationSeedResult> {
  const rows = prepared(terms);
  let inserted = 0;
  await db.transaction(async (tx) => {
    await tx.insert(moderationSettings).values({ id: 1 }).onConflictDoNothing();
    for (const row of rows) {
      const written = await tx
        .insert(bannedTerms)
        .values({ ...row, active: true })
        .onConflictDoNothing({ target: bannedTerms.normalized })
        .returning({ id: bannedTerms.id });
      inserted += written.length;
    }
  });
  return { terms: rows.length, inserted };
}
