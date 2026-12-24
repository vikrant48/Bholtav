import { Module } from '@nestjs/common';
import { OffersCoreModule } from '../offers/offers-core.module.js';
import { ReviewsController } from './reviews.controller.js';
import { ReviewsRepository } from './reviews.repository.js';
import { ReviewsService } from './reviews.service.js';

/**
 * Reviews (Step 18): rating a completed order (double-blind) and the public list of a user's
 * reviews. The order view uses `ReviewsService.orderReviewStates` (OrdersModule imports this
 * module). Revealing reviews whose window ended and the Trust Score are the worker's.
 */
@Module({
  imports: [OffersCoreModule],
  controllers: [ReviewsController],
  providers: [ReviewsRepository, ReviewsService],
  exports: [ReviewsService],
})
export class ReviewsModule {}
