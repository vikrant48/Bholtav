import { Inject, Injectable } from '@nestjs/common';
import {
  type Database,
  eq,
  marketplaceSettings,
  moderationSettings,
  type ModerationSettingsRow,
  sql,
  type Tx,
} from '@bholtav/db';
import {
  ADMIN_AUDIT_ACTIONS,
  type AdminSettings,
  type UpdateMarketplaceSettingsRequest,
  type UpdateModerationSettingsRequest,
} from '@bholtav/validation';
import type { AuthContext, RequestMeta } from '../../auth/auth.types.js';
import { AuditLogRepository } from '../../auth/repositories/audit-log.repository.js';
import { DATABASE } from '../../database/database.module.js';
import {
  ModerationSettingsService,
  toModerationSettings,
} from '../../moderation/moderation-settings.service.js';
import {
  MarketplaceSettingsService,
  toAdminMarketplaceSettings,
} from '../../offers/marketplace-settings.service.js';
import { RateLimiter } from '../../rate-limit/rate-limiter.service.js';
import { ADMIN_WRITE_LIMIT } from '../admin.constants.js';

/** The keys whose value changed (audit metadata). */
function changedKeys<T extends object>(before: T, after: T): (keyof T)[] {
  return (Object.keys(after) as (keyof T)[]).filter((key) => before[key] !== after[key]);
}

/**
 * The settings editor (admins only, Step 20; brief §8.3: every fee and timer stored in the
 * database, never hardcoded): the marketplace numbers (bargaining, Secure Pay fee and timers,
 * reviews, listing and alert timings) and the moderation numbers. Each save writes the whole form
 * (ranges checked by Zod and by the database CHECKs) and one audit entry with the values before
 * and after, in its transaction. The API caches are dropped at once; the worker reads the values
 * again within 60 s.
 */
@Injectable()
export class AdminSettingsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly marketplace: MarketplaceSettingsService,
    private readonly moderation: ModerationSettingsService,
    private readonly audit: AuditLogRepository,
    private readonly limiter: RateLimiter,
  ) {}

  async get(): Promise<AdminSettings> {
    const [market, moderationRow] = await Promise.all([
      this.marketplace.row(),
      this.moderationRow(this.database.primary),
    ]);
    return {
      marketplace: {
        ...toAdminMarketplaceSettings(market),
        updatedAt: market.updatedAt.toISOString(),
      },
      moderation: {
        ...toModerationSettings(moderationRow),
        updatedAt: moderationRow.updatedAt.toISOString(),
      },
    };
  }

  async updateMarketplace(
    admin: AuthContext,
    input: UpdateMarketplaceSettingsRequest,
    meta: RequestMeta,
  ): Promise<AdminSettings> {
    await this.limiter.consume('admin:write', admin.userId, ADMIN_WRITE_LIMIT);
    await this.database.primary.transaction(async (tx) => {
      const before = toAdminMarketplaceSettings(await this.marketplace.lockRow(tx));
      await tx
        .update(marketplaceSettings)
        .set({ ...input, updatedAt: sql`now()` })
        .where(eq(marketplaceSettings.id, 1));
      await this.audit.write(tx, {
        actorType: 'admin',
        actorUserId: admin.userId,
        action: ADMIN_AUDIT_ACTIONS.MarketplaceSettingsUpdated,
        entityType: 'marketplace_settings',
        entityId: '1',
        meta,
        metadata: { before, after: input, changed: changedKeys(before, input) },
      });
    });
    await this.marketplace.invalidate();
    return this.get();
  }

  async updateModeration(
    admin: AuthContext,
    input: UpdateModerationSettingsRequest,
    meta: RequestMeta,
  ): Promise<AdminSettings> {
    await this.limiter.consume('admin:write', admin.userId, ADMIN_WRITE_LIMIT);
    await this.database.primary.transaction(async (tx) => {
      const before = toModerationSettings(await this.moderationRow(tx, true));
      await tx
        .update(moderationSettings)
        .set({ ...input, updatedAt: sql`now()` })
        .where(eq(moderationSettings.id, 1));
      await this.audit.write(tx, {
        actorType: 'admin',
        actorUserId: admin.userId,
        action: ADMIN_AUDIT_ACTIONS.ModerationSettingsUpdated,
        entityType: 'moderation_settings',
        entityId: '1',
        meta,
        metadata: { before, after: input, changed: changedKeys(before, input) },
      });
    });
    await this.moderation.invalidate();
    return this.get();
  }

  private async moderationRow(
    executor: Database['primary'] | Tx,
    lock = false,
  ): Promise<ModerationSettingsRow> {
    const query = executor.select().from(moderationSettings).where(eq(moderationSettings.id, 1));
    const [row] = lock ? await query.for('update') : await query;
    if (row === undefined) throw new Error('moderation_settings has no row');
    return row;
  }
}
