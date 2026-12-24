import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { MarketplaceSettingsModule } from '../offers/marketplace-settings.module.js';
import { SearchModule } from '../search/search.module.js';
import { AlertsProcessor } from './alerts.processor.js';
import { AlertsRepository } from './alerts.repository.js';
import { PriceDropAlertsService } from './price-drop-alerts.service.js';
import { SavedSearchAlertScheduler } from './saved-search-alert-scheduler.js';
import { SavedSearchAlertsService } from './saved-search-alerts.service.js';
import { SavedSearchMatchingService } from './saved-search-matching.service.js';

/**
 * In-app alerts (Step 13): new listings matching saved searches (batched per saved search) and
 * price drops on saved listings. Each alert is a `notifications` row, announced and pushed through
 * the NotificationDispatcher (Step 16).
 */
@Module({
  imports: [SearchModule, NotificationsModule, MarketplaceSettingsModule],
  providers: [
    AlertsRepository,
    SavedSearchAlertScheduler,
    SavedSearchMatchingService,
    SavedSearchAlertsService,
    PriceDropAlertsService,
    AlertsProcessor,
  ],
})
export class AlertsModule {}
