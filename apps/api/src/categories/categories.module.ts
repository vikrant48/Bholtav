import { Module } from '@nestjs/common';
import { CategoriesCache } from './categories.cache.js';
import { CategoriesController } from './categories.controller.js';
import { CategoriesRepository } from './categories.repository.js';
import { CategoriesService } from './categories.service.js';

@Module({
  controllers: [CategoriesController],
  providers: [CategoriesRepository, CategoriesCache, CategoriesService],
  exports: [CategoriesService],
})
export class CategoriesModule {}
