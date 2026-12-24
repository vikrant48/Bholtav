import { Module } from '@nestjs/common';
import { BlocksService } from './blocks.service.js';
import { ModerationSettingsService } from './moderation-settings.service.js';
import { NewAccountLimitsService } from './new-account-limits.service.js';
import { UserBlocksRepository } from './user-blocks.repository.js';

/**
 * The parts of moderation (Step 19) that other features enforce: blocks (chat, offers, orders,
 * search and feed), the new-account limits (listing publish, chat start, offer start) and the
 * moderation settings. Depends only on the database and Redis, so every feature module can import
 * it without cycles; the report and moderator endpoints are in ModerationModule.
 */
@Module({
  providers: [
    UserBlocksRepository,
    BlocksService,
    ModerationSettingsService,
    NewAccountLimitsService,
  ],
  exports: [BlocksService, ModerationSettingsService, NewAccountLimitsService],
})
export class ModerationCoreModule {}
