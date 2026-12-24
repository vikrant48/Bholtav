import type { NewUserTrustRow } from '@bholtav/db';
import {
  TRUST_FORMULA_VERSION,
  type TrustScoreInput,
  type TrustScoreResult,
} from '@bholtav/validation';

/**
 * Raw values of the trust queries. PostgreSQL `count(*)` / `sum()` arrive as strings (bigint /
 * numeric), `percentile_cont` as a number, times as Date or string depending on the driver path.
 */
export interface RawTrustFacts {
  readonly phoneVerified: boolean;
  readonly emailVerified: boolean;
  readonly idVerified: boolean;
  readonly ratingCount: number | string;
  readonly ratingSum: number | string;
  readonly completedSales: number | string;
  readonly completedPurchases: number | string;
  readonly accountCreatedAt: Date | string;
}

/** Raw result of the response time query (median first reply as a seller). */
export interface RawResponseTime {
  readonly medianSeconds: number | string | null;
  readonly replied: number | string;
}

function whole(value: number | string | null | undefined): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/**
 * The input of `computeTrustScore` from the gathered facts. `upheldReports`: reports against the
 * user upheld by a moderator in the last 180 days (Step 19; the caller passes it).
 */
export function toTrustScoreInput(
  facts: RawTrustFacts,
  response: RawResponseTime,
  upheldReports: number,
): TrustScoreInput {
  const replied = whole(response.replied);
  const median =
    response.medianSeconds === null || replied === 0
      ? null
      : Math.max(0, Math.round(Number(response.medianSeconds)));
  return {
    phoneVerified: facts.phoneVerified,
    emailVerified: facts.emailVerified,
    idVerified: facts.idVerified,
    ratingCount: whole(facts.ratingCount),
    ratingSum: whole(facts.ratingSum),
    completedSales: whole(facts.completedSales),
    completedPurchases: whole(facts.completedPurchases),
    medianResponseSeconds: median === null || Number.isNaN(median) ? null : median,
    respondedConversations: replied,
    accountCreatedAt: toDate(facts.accountCreatedAt),
    upheldReports: whole(upheldReports),
  };
}

/** The `user_trust` row of a computed score. */
export function toUserTrustRow(
  userId: string,
  input: TrustScoreInput,
  result: TrustScoreResult,
  computedAt: Date,
): NewUserTrustRow {
  return {
    userId,
    score: result.score,
    isNew: result.isNew,
    badges: [...result.badges],
    ratingAvg: result.ratingAvg,
    ratingCount: input.ratingCount,
    completedSales: input.completedSales,
    completedPurchases: input.completedPurchases,
    medianResponseSeconds: input.medianResponseSeconds,
    respondedConversations: input.respondedConversations,
    upheldReports: input.upheldReports,
    components: { ...result.components },
    computedAt,
    formulaVersion: TRUST_FORMULA_VERSION,
  };
}

/** What other services see of a stored score: a change of any of these is announced. */
export interface VisibleTrust {
  readonly score: number;
  readonly isNew: boolean;
  readonly badges: readonly string[];
}

/** Whether the score, the "New" state or the badges changed (no previous row: changed). */
export function trustChanged(previous: VisibleTrust | undefined, next: VisibleTrust): boolean {
  if (previous === undefined) return true;
  if (previous.score !== next.score || previous.isNew !== next.isNew) return true;
  const before = [...previous.badges].sort();
  const after = [...next.badges].sort();
  return before.length !== after.length || before.some((badge, index) => badge !== after[index]);
}
