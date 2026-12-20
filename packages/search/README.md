# @bholtav/search

The OpenSearch listings index, shared by the worker (writes) and the API (reads, Step 11).
Backend only: frontends never talk to OpenSearch.

- `listingsIndexBody()` – settings, analyzers and the strict mapping (`dynamic: strict`: a field
  that is not in the mapping is refused, so nothing private can slip in).
  - Text fields (`title`, `description`, `attributeText`, `locality`) use the ICU tokenizer with
    Hindi normalisation, plus sub-fields `.en` (English stemming), `.hi` (Hindi stemming) and
    `.translit` (Devanagari → Latin, so Hinglish spellings match). Queries add the synonyms in
    `synonyms.ts` ("मोबाइल" = "mobile" = "phone").
  - Facets/filters: `pricePaise`, `condition`, `categoryIds` (leaf + parent), `attributes`
    (nested `key` + `value` or `number`), `createdAt`/`publishedAt`, `sellerTrustScore`,
    `approxLocation` (`geo_point`, the ~1 km public point).
- `toListingSearchDocument()` – listing row → document, or `null` when the listing must not be in
  the index (not active, seller not active).
- Index admin: `ensureListingsAlias`, `createListingsIndex`, `switchListingsAlias`,
  `deleteUnusedListingsIndices`. The alias `<prefix>-listings` points at
  `<prefix>-listings-v<LISTINGS_INDEX_VERSION>-<time>`.

Needs the `analysis-icu` plugin (installed in the local Docker image; built into AWS OpenSearch
Service).

Changing the mapping or analyzers: bump `LISTINGS_INDEX_VERSION`, then run `pnpm search:reindex`
after deploying.
