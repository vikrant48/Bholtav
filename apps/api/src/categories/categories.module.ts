import { Module } from '@nestjs/common';
import { CategoriesCache } from './categories.cache.js';
import { CategoriesController } from './categories.controller.js';
import { CategoriesRepository } from './categories.repository.js';
import { CategoriesService } from './categories.service.js';

@Module({
  controllers: [CategoriesController],
  providers: [CategoriesRepository, CategoriesCache, CategoriesService],
  // CategoriesCache: the admin category editor clears it (Step 20).
  exports: [CategoriesService, CategoriesCache],
})
export class CategoriesModule {}
