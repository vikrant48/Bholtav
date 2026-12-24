import { Module } from '@nestjs/common';
import { PublicProfileCache } from './public-profile.cache.js';
import { PublicProfilesRepository } from './public-profiles.repository.js';
import { PublicProfilesService } from './public-profiles.service.js';
import { UsersController } from './users.controller.js';

/**
 * Public profiles and Trust Scores (Step 18). The scores are computed by the worker
 * (`trust-score` queue, table `user_trust`); the API only shows them. The profile cache is
 * exported so profile edits and account deletion can drop the cached copy.
 */
@Module({
  controllers: [UsersController],
  providers: [PublicProfilesRepository, PublicProfilesService, PublicProfileCache],
  exports: [PublicProfileCache],
})
export class UsersModule {}
