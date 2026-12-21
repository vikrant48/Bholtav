import { Module } from '@nestjs/common';
import { CategoriesModule } from '../categories/categories.module.js';
import { SavedSearchesController } from './saved-searches.controller.js';
import { SavedSearchesRepository } from './saved-searches.repository.js';
import { SavedSearchesService } from './saved-searches.service.js';

/** Saved searches (Step 13). Account deletion uses SavedSearchesService.deleteAllOf. */
@Module({
  imports: [CategoriesModule],
  controllers: [SavedSearchesController],
  providers: [SavedSearchesRepository, SavedSearchesService],
  exports: [SavedSearchesService],
})
export class SavedSearchesModule {}
