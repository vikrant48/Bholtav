import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { SessionsRepository } from '../auth/repositories/sessions.repository.js';
import { ListingsModule } from '../listings/listings.module.js';
import { UsersModule } from '../users/users.module.js';
import { OffersCoreModule } from '../offers/offers-core.module.js';
import {
  AdminModerationController,
  AdminReviewsController,
} from './admin-moderation.controller.js';
import { AdminModerationService } from './admin-moderation.service.js';
import { BlocksController } from './blocks.controller.js';
import { ModerationCasesRepository } from './moderation-cases.repository.js';
import { ModerationCoreModule } from './moderation-core.module.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

/**
 * Moderation + anti-fraud endpoints (Step 19): reports, blocks and the moderator API (queue,
 * case resolution, suspensions, hidden reviews; the admin UI comes in Step 20). The automatic
 * listing review (banned terms, image checks, duplicates, price, new-account bursts) is the
 * worker's (apps/worker/src/listings).
 */
@Module({
  // AuthModule: SessionRevocations (suspension ends sessions at once); ListingsModule: the cached
  // public listing pages; UsersModule: the cached public profiles.
  // OffersCoreModule: the marketplace settings (listing timings when a moderator approves).
  imports: [ModerationCoreModule, AuthModule, ListingsModule, UsersModule, OffersCoreModule],
  controllers: [
    ReportsController,
    BlocksController,
    AdminModerationController,
    AdminReviewsController,
  ],
  providers: [
    ModerationCasesRepository,
    ReportsService,
    AdminModerationService,
    // Stateless (every method takes the caller's transaction).
    SessionsRepository,
  ],
  // The admin panel (AdminModule, Step 20): suspensions, the case repository.
  exports: [AdminModerationService, ModerationCasesRepository],
})
export class ModerationModule {}
