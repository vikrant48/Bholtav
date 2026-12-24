import { Module } from '@nestjs/common';
import { ListingCache } from '../listings/listing-cache.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AccountSanctionsRepository } from './account-sanctions.repository.js';
import { AccountSanctionsService } from './account-sanctions.service.js';
import { ListingModerationAlertsService } from './listing-moderation-alerts.service.js';
import { ModerationCoreModule } from './moderation-core.module.js';
import { ModerationProcessor } from './moderation.processor.js';

/**
 * Moderation jobs (Step 19): the seller alerts about rejected and removed listings. The listing
 * review itself runs in the listings module, photo checks in the media module, Trust Score
 * recomputes in the trust module and search re-syncs in the search module (outbox routes).
 * Step 20: suspensions end automatically (every 5 minutes) and a ban's remaining live listings are
 * removed (`user.banned`).
 */
@Module({
  imports: [ModerationCoreModule, NotificationsModule],
  providers: [
    ListingModerationAlertsService,
    AccountSanctionsRepository,
    AccountSanctionsService,
    ListingCache,
    ModerationProcessor,
  ],
})
export class ModerationModule {}
