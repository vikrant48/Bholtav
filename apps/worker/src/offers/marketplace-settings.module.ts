import { Module } from '@nestjs/common';
import { MarketplaceSettingsService } from './marketplace-settings.service.js';

/**
 * The admin-editable marketplace settings (`marketplace_settings`, cached ≤ 60 s), shared by the
 * bargaining, order, listing and alert jobs. One instance per process, so one cache.
 */
@Module({
  providers: [MarketplaceSettingsService],
  exports: [MarketplaceSettingsService],
})
export class MarketplaceSettingsModule {}
