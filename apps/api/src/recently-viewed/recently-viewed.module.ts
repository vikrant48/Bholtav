import { Module } from '@nestjs/common';
import { RecentlyViewedController } from './recently-viewed.controller.js';
import { RecentlyViewedRepository } from './recently-viewed.repository.js';
import { RecentlyViewedService } from './recently-viewed.service.js';

/** Recently viewed listings (Step 13). Account deletion uses RecentlyViewedService.deleteAllOf. */
@Module({
  controllers: [RecentlyViewedController],
  providers: [RecentlyViewedRepository, RecentlyViewedService],
  exports: [RecentlyViewedService],
})
export class RecentlyViewedModule {}
