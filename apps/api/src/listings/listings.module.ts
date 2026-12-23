import { Module } from '@nestjs/common';
import { CategoriesModule } from '../categories/categories.module.js';
import { MediaModule } from '../media/media.module.js';
import { ListingsCache } from './listings.cache.js';
import { ListingsController, MyListingsController } from './listings.controller.js';
import { ListingsRepository } from './listings.repository.js';
import { ListingsService } from './listings.service.js';

@Module({
  imports: [CategoriesModule, MediaModule],
  controllers: [ListingsController, MyListingsController],
  providers: [ListingsRepository, ListingsCache, ListingsService],
  exports: [ListingsService, ListingsCache],
})
export class ListingsModule {}
