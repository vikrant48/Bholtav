import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ReviewEventsService } from './review-events.service.js';
import { ReviewRevealService } from './review-reveal.service.js';
import { TrustRefreshService } from './trust-refresh.service.js';
import { TrustScoreRequests } from './trust-score-requests.js';
import { TrustScoreService } from './trust-score.service.js';
import { TrustProcessor } from './trust.processor.js';
import { TrustRepository } from './trust.repository.js';

/**
 * Reviews + Trust Score (Step 18): Trust Score recomputes (`trust-score` queue, one job per user),
 * the review / order / payout events that ask for them and the review notifications
 * (`review-events`), the hourly review reveal of the double-blind reviews and the nightly refresh.
 * Search re-indexes a seller's active listings from `trust.score_changed` (search module).
 */
@Module({
  imports: [NotificationsModule],
  providers: [
    TrustRepository,
    TrustScoreRequests,
    TrustScoreService,
    ReviewRevealService,
    TrustRefreshService,
    ReviewEventsService,
    TrustProcessor,
  ],
})
export class TrustModule {}
