import type { Database } from '@bholtav/db';
import type { SearchClient } from '@bholtav/search';
import type { Redis } from 'ioredis';
import type { Env } from '../../src/config/env.js';
import { ListingCache } from '../../src/listings/listing-cache.js';
import { ListingModerationService } from '../../src/listings/listing-moderation.service.js';
import { ListingsRepository } from '../../src/listings/listings.repository.js';
import { BannedTermsService } from '../../src/moderation/banned-terms.service.js';
import { ListingSignalsService } from '../../src/moderation/listing-signals.service.js';
import { MarketPriceService } from '../../src/moderation/market-price.service.js';
import { ModerationSettingsService } from '../../src/moderation/moderation-settings.service.js';
import { ModerationRepository } from '../../src/moderation/moderation.repository.js';
import { MarketplaceSettingsService } from '../../src/offers/marketplace-settings.service.js';

/** A search client that is always down: the price check is then skipped (as in production). */
export const UNAVAILABLE_SEARCH = {
  search: () => Promise.reject(new Error('OpenSearch is not used in this test')),
} as unknown as SearchClient;

/** The listing review with its real database services (tests only). */
export function createListingModeration(
  db: Database,
  redis: Redis,
  env: Env,
  search: SearchClient = UNAVAILABLE_SEARCH,
): { moderation: ListingModerationService; repository: ListingsRepository } {
  const repository = new ListingsRepository(db);
  const cases = new ModerationRepository(db);
  const signals = new ListingSignalsService(
    cases,
    new BannedTermsService(db),
    new MarketPriceService(search, env),
    env,
  );
  const moderation = new ListingModerationService(
    repository,
    new ListingCache(redis),
    signals,
    new ModerationSettingsService(db),
    cases,
    new MarketplaceSettingsService(db),
  );
  return { moderation, repository };
}
