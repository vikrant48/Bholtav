import { Inject, Injectable } from '@nestjs/common';
import { asc, bannedTerms, type Database, eq } from '@bholtav/db';
import { type BannedTermInput, type BannedTermMatch, findBannedTerms } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';

/** How long the active banned terms are kept before reading them again (admins edit them, Step 20: ≤ 60 s). */
export const BANNED_TERMS_CACHE_MS = 60_000;

/**
 * The active banned terms (`banned_terms`, seeded with `pnpm db:seed-moderation`), cached for
 * `BANNED_TERMS_CACHE_MS`, and the matching of listing texts against them (whole tokens of the
 * normalized text, `findBannedTerms`). Matches are for moderators only.
 */
@Injectable()
export class BannedTermsService {
  private cached:
    { readonly terms: readonly BannedTermInput[]; readonly until: number } | undefined;

  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async terms(now = Date.now()): Promise<readonly BannedTermInput[]> {
    if (this.cached !== undefined && this.cached.until > now) return this.cached.terms;
    const terms = await this.database.primary
      .select({
        id: bannedTerms.id,
        term: bannedTerms.normalized,
        severity: bannedTerms.severity,
        category: bannedTerms.category,
      })
      .from(bannedTerms)
      .where(eq(bannedTerms.active, true))
      .orderBy(asc(bannedTerms.normalized));
    this.cached = { terms, until: now + BANNED_TERMS_CACHE_MS };
    return terms;
  }

  /** The banned terms found in any of the texts (each term once; texts are matched one by one). */
  async find(texts: readonly string[]): Promise<BannedTermMatch[]> {
    const terms = await this.terms();
    if (terms.length === 0) return [];
    const found = new Map<string, BannedTermMatch>();
    for (const text of texts) {
      if (text.trim() === '') continue;
      for (const match of findBannedTerms(text, terms)) found.set(match.termId, match);
    }
    return [...found.values()];
  }
}

/**
 * The texts of a listing that are matched: title, description, reason for selling and the text
 * values of its category details (option codes are ours, so only free strings matter).
 */
export function listingTexts(listing: {
  readonly title: string | null;
  readonly description: string | null;
  readonly reasonForSelling: string | null;
  readonly details: Readonly<Record<string, unknown>>;
}): string[] {
  const texts = [listing.title, listing.description, listing.reasonForSelling].filter(
    (text): text is string => text !== null,
  );
  for (const value of Object.values(listing.details)) {
    if (typeof value === 'string') texts.push(value);
    else if (Array.isArray(value)) {
      for (const item of value) if (typeof item === 'string') texts.push(item);
    }
  }
  return texts;
}
