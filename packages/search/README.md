# @bholtav/search

The OpenSearch listings index, shared by the worker (writes) and the API (reads).
Backend only: frontends never talk to OpenSearch.

- `listingsIndexBody()` – settings, analyzers and the strict mapping (`dynamic: strict`: a field
  that is not in the mapping is refused, so nothing private can slip in).
  - Text fields (`title`, `description`, `attributeText`, `locality`) use the ICU tokenizer with
    Hindi normalisation, plus sub-fields `.en` (English stemming), `.hi` (Hindi stemming) and
    `.translit` (Devanagari → Latin, so Hinglish spellings match). Queries add the synonyms in
    `synonyms.ts` ("मोबाइल" = "mobile" = "phone").
  - Facets/filters: `pricePaise`, `condition`, `categoryIds` (leaf + parent), `attributes`
    (nested `key` + `value` or `number`), `createdAt`/`publishedAt`, `sellerTrustScore`,
    `sellerVerified`, `sitemapShard` (0–255, the last byte of the ID: one query per website
    sitemap file),
    `approxLocation` (`geo_point`, the ~1 km public point).
- `toListingSearchDocument()` – listing row → document, or `null` when the listing must not be in
  the index (not active, seller not active).
- `buildListingSearchBody()` / `parseListingSearchResponse()` – search and home feed requests
  (text in every language, filters, facets counted without their own filter, sorts ending with
  `id` for `search_after` paging, freshness/proximity/quality scoring for "recommended").
- Index admin: `ensureListingsAlias`, `createListingsIndex`, `switchListingsAlias`,
  `deleteUnusedListingsIndices`. The alias `<prefix>-listings` points at
  `<prefix>-listings-v<LISTINGS_INDEX_VERSION>-<time>`.
- `buildListingMatchQuery()` – only the bool query of a search (text + every filter: category,
  distance, price, condition, verified, category fields), without scoring, sorting, facets or
  "posted within". Search requests are built from the same code.
- Saved searches (Step 13): the percolator index `<prefix>-saved-searches` →
  `<prefix>-saved-searches-v<SAVED_SEARCHES_INDEX_VERSION>-l<LISTINGS_INDEX_VERSION>-<time>`
  (`savedSearchesIndexBody()`: the listing fields and analysis plus `query` (percolator),
  `savedSearchId`, `userId`). `listingMatchParamsSchema` reads `saved_searches.search_params`,
  `toSavedSearchDocument()` builds a document, `buildSavedSearchPercolateBody()` /
  `parseSavedSearchPercolateResponse()` find the saved searches a new listing matches (paged by
  `savedSearchId`, the seller's own searches left out). Admin: `ensureSavedSearchesAlias`,
  `createSavedSearchesIndex`, `switchSavedSearchesAlias`, `deleteUnusedSavedSearchesIndices`,
  `isCurrentSavedSearchesIndex`.

Needs the `analysis-icu` plugin (installed in the local Docker image; built into AWS OpenSearch
Service).

Changing the mapping or analyzers: bump `LISTINGS_INDEX_VERSION`, then run `pnpm search:reindex`
after deploying. The saved-searches index must be rebuilt too (its queries are parsed against the
listing fields when indexed): its index name carries both versions, so a stale one is detectable
with `isCurrentSavedSearchesIndex`. Bump `SAVED_SEARCHES_INDEX_VERSION` when only its own mapping
changes.
