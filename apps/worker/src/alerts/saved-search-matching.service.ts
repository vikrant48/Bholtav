import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  buildSavedSearchPercolateBody,
  parseSavedSearchPercolateResponse,
  SAVED_SEARCH_PERCOLATE_PAGE_SIZE,
  savedSearchesAlias,
  type SearchClient,
  toListingSearchDocument,
} from '@bholtav/search';
import { ENV, type Env } from '../config/env.js';
import { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import { SavedSearchesIndexGuard } from '../search/saved-search-indexing.processor.js';
import { SEARCH_CLIENT } from '../search/search-client.provider.js';
import { SearchRepository } from '../search/search.repository.js';
import { AlertsRepository } from './alerts.repository.js';
import { SavedSearchAlertScheduler } from './saved-search-alert-scheduler.js';

export type MatchResult =
  | { readonly skipped: true; readonly reason: string }
  | { readonly skipped: false; readonly matched: number; readonly scheduled: number };

/**
 * Finds the saved searches a newly published listing matches (Step 13). The listing's search
 * document (built from the current row exactly as the search indexer builds it) is percolated
 * against the saved-searches index, page by page; each match is recorded once, and the alert job
 * of every saved search with a new match is scheduled (batched: at most one alert per window).
 *
 * Idempotent: a retry or a second delivery of the event records nothing new, and scheduling is
 * deduplicated per saved search.
 */
@Injectable()
export class SavedSearchMatchingService {
  private readonly logger = new Logger('SavedSearchMatching');

  constructor(
    @Inject(SEARCH_CLIENT) private readonly client: SearchClient,
    @Inject(ENV) private readonly env: Env,
    private readonly listings: SearchRepository,
    private readonly repository: AlertsRepository,
    private readonly scheduler: SavedSearchAlertScheduler,
    private readonly index: SavedSearchesIndexGuard,
    private readonly settings: MarketplaceSettingsService,
  ) {}

  async match(listingId: string): Promise<MatchResult> {
    const source = (await this.listings.loadSources([listingId])).get(listingId);
    const document = source === undefined ? null : toListingSearchDocument(source);
    // Gone, no longer active, or its seller is not active: nobody should be alerted about it.
    if (document === null) return { skipped: true, reason: 'listing not searchable' };

    await this.index.ensureReady();
    const windowMinutes = (await this.settings.timings()).savedSearchAlertWindowMinutes;
    const alias = savedSearchesAlias(this.env.OPENSEARCH_INDEX_PREFIX);
    let matched = 0;
    let scheduled = 0;
    for (let searchAfter: string | undefined; ;) {
      const response = await this.client.search({
        index: alias,
        body: buildSavedSearchPercolateBody(document, { searchAfter }),
      });
      const hits = parseSavedSearchPercolateResponse(response.body);
      if (hits.length === 0) break;
      matched += hits.length;

      const due = await this.repository.insertMatches(
        listingId,
        document.sellerId,
        hits.filter((hit) => hit.userId !== document.sellerId).map((hit) => hit.savedSearchId),
        windowMinutes,
      );
      for (const alert of due) {
        await this.scheduler.schedule(alert.savedSearchId, alert.delayMs);
      }
      scheduled += due.length;

      if (hits.length < SAVED_SEARCH_PERCOLATE_PAGE_SIZE) break;
      searchAfter = hits[hits.length - 1]?.savedSearchId;
    }
    if (scheduled > 0) {
      this.logger.debug(
        `Listing ${listingId} matched ${String(matched)} saved searches (${String(scheduled)} alerts scheduled)`,
      );
    }
    return { skipped: false, matched, scheduled };
  }
}
