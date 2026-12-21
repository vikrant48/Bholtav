# @bholtav/validation

Zod 4 schemas shared by the clients (web, admin, mobile) and the servers (api, realtime, worker), so
every input is checked with the same rules on both sides (brief §5).

Runs unchanged in Node, browsers and React Native (Hermes): it uses only ECMAScript built-ins and
`Intl`. `zod` is a peer dependency.

## Error messages are keys, not sentences

The UI is English + Hindi, so every issue a schema reports has a stable key as its `message`
(`validation.phone.invalid`, `validation.price.too_low`, ...). Translate the key in the client and
fall back to a generic text for anything else:

```ts
import { indianMobileSchema, isValidationMessageKey } from '@bholtav/validation';

const result = indianMobileSchema.safeParse(input);
if (!result.success) {
  const message = result.error.issues[0]?.message ?? '';
  showError(isValidationMessageKey(message) ? t(message) : t('validation.invalid'));
}
```

Keys are listed in `ValidationMessage`. Never rename a key that has shipped.

## What's inside

| Export                                                                                                                   | What it does                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `indianMobileSchema`                                                                                                     | Phone typed by a user (`098765 43210`, `+91 98765-43210`, `0091...`) → E.164 `+919876543210`. India mobiles only.                                                                                                                                                                                                             |
| `e164IndianMobileSchema`                                                                                                 | Already-normalized `+91XXXXXXXXXX` only (database, server-to-server).                                                                                                                                                                                                                                                         |
| `normalizeIndianMobile(input)`                                                                                           | Same rules as the schema, returns `string \| null`. For as-you-type checks.                                                                                                                                                                                                                                                   |
| `emailSchema`                                                                                                            | Trims, lowercases, max 254 characters.                                                                                                                                                                                                                                                                                        |
| `amountPaiseSchema`                                                                                                      | Any amount in paise: non-negative safe integer (fees, payments).                                                                                                                                                                                                                                                              |
| `priceSchema`                                                                                                            | Listing / offer price in paise: whole rupees, Rs 1 to Rs 10 crore.                                                                                                                                                                                                                                                            |
| `priceInputRupeesSchema`                                                                                                 | Price typed in a form (`12500`, `'1,25,000'`, `'₹ 1,25,000'`, `'Rs. 999'`, `'INR 50'`) → paise.                                                                                                                                                                                                                               |
| `rupeesToPaise`, `paiseToRupees`, `formatInr`                                                                            | Conversions (throw `RangeError` on bad input) and display: `formatInr(12500000)` → `₹1,25,000`.                                                                                                                                                                                                                               |
| `latitudeSchema`, `longitudeSchema`, `coordinatesSchema`                                                                 | Finite degrees in range, `{ lat, lng }` in JSON bodies.                                                                                                                                                                                                                                                                       |
| `coordinatesQuerySchema`                                                                                                 | `{ lat, lng }` from query strings, parsed strictly (no `z.coerce`: `''` is rejected, not 0).                                                                                                                                                                                                                                  |
| `cursorSchema`, `paginationQuerySchema`, `cursorPageSchema`                                                              | Cursor pagination (never OFFSET): `?cursor=...&limit=50`, limit 1..100, default 20.                                                                                                                                                                                                                                           |
| `createCursorCodec(payloadSchema)`                                                                                       | Encodes a keyset position as an opaque base64url cursor and decodes it safely.                                                                                                                                                                                                                                                |
| `userRoleSchema`, `listingStatusSchema`, `itemConditionSchema`, ...                                                      | `z.enum` over the tuples in `@bholtav/shared-types`.                                                                                                                                                                                                                                                                          |
| `healthResponseSchema`, `dependencyCheckSchema`                                                                          | The health endpoint contract; a type test keeps it identical to `HealthResponse`.                                                                                                                                                                                                                                             |
| `validationErrorResponseSchema`, `validationIssueSchema`                                                                 | Body of every API `400` caused by failed validation: `{ statusCode, error, message, issues[] }`.                                                                                                                                                                                                                              |
| `attributeSchemaSchema`, `listingDetailsSchema(fields)`, `mergeAttributeSchemas`                                         | A category's listing fields (type, options, required, min/max, filterable) and the check of `listing.details` against them, used by the sell form and the API.                                                                                                                                                                |
| `categoryListSchema`, `categoryDetailSchema`, `localizedTextSchema`                                                      | Category API responses; names and labels as `{ en, hi }`.                                                                                                                                                                                                                                                                     |
| `createMediaUploadSchema`, `mediaSchema`, `mediaUploadSchema`, `MediaErrorCode`                                          | Media uploads: allowed types and sizes per purpose (images 15 MiB, video 150 MiB, 5–10 s), the optional video `clip` (5–10 s window within the first `MAX_SOURCE_VIDEO_SECONDS` = 180 s), the media item and its upload target.                                                                                               |
| `writeListingSchema`, `myListingSchema`, `publicListingSchema`, `ListingErrorCode`                                       | Listings: draft fields (all optional), publish requirements, the seller's own view (private fields) and the public view (approximate location, no hidden minimum price).                                                                                                                                                      |
| `SELL_STEPS`, `sellStepIssues`, `firstIncompleteSellStep`, `sellStepOfIssuePath`, `diffListingPatch`, `sellWizardMode`   | Sell wizard rules shared by web and mobile: steps and what each needs before publishing, mapping API issue paths to steps, PATCH bodies with only the changed fields, draft/edit/read-only mode by status.                                                                                                                    |
| `defaultVideoClip`, `clampVideoClip`, `needsVideoClip`, `sourceVideoDurationProblem`                                     | Video trim: the starting 5–10 s window, keeping an edited window valid, and whether the upload must send a `clip`.                                                                                                                                                                                                            |
| `savedListingSchema`, `favoritesPageSchema`, `savedSearchCreateSchema`, `notificationSchema`, `recentlyViewedListSchema` | Favourites, saved searches, in-app alerts and recently viewed (Step 13): saved listings (`unavailable` ones carry only ID, title and status), saved-search params (`savedSearchParamsOf`), alert types and their `data`, limits (`MAX_FAVORITES_PER_USER` 500, `MAX_SAVED_SEARCHES_PER_USER` 20, `RECENTLY_VIEWED_LIMIT` 50). |

All money is an integer number of **paise** (1 rupee = 100 paise). `MAX_PRICE_PAISE` (10^10) does not
fit in a 32-bit integer, so price columns must be `BIGINT`.

## Examples

### Forms (web and mobile)

```ts
import { emailSchema, indianMobileSchema, priceInputRupeesSchema } from '@bholtav/validation';
import { z } from 'zod';

const sellForm = z.object({ price: priceInputRupeesSchema });
sellForm.parse({ price: '₹ 1,25,000' }); // { price: 12500000 } (paise)

indianMobileSchema.parse('098765 43210'); // '+919876543210'
emailSchema.parse('  Ravi@Example.com '); // 'ravi@example.com'
```

### API request validation (NestJS)

Nest validates with the schema's Standard Schema interface. A request that fails validation gets a
`400` whose body matches `validationErrorResponseSchema`: `{ statusCode: 400, error: 'Bad Request',
message: 'validation.invalid', issues: [{ path, message }] }`, where each `message` is one of our
key (at most `MAX_REPORTED_ISSUES` issues): messages that are not keys, such as Zod's English
defaults for schemas that set none, are sent as `validation.invalid`. Rejected values are never
included.

Only schema validation uses this shape. A request the server cannot read at all (malformed JSON,
body too large, unsupported content type) gets Nest's plain `{ statusCode, message }` error, so
clients should parse a `400` with `validationErrorResponseSchema.safeParse` and fall back to a
generic message. Example of a schema-validated query:

```ts
import { coordinatesQuerySchema, paginationQuerySchema } from '@bholtav/validation';

const nearbyListingsQuery = paginationQuerySchema.extend(coordinatesQuerySchema.shape);
nearbyListingsQuery.parse({ lat: '28.61', lng: '77.20', limit: '50' });
// { lat: 28.61, lng: 77.2, limit: 50 }
```

### Cursors

```ts
import { createCursorCodec } from '@bholtav/validation';
import { z } from 'zod';

const listingsCursor = createCursorCodec(z.object({ createdAt: z.iso.datetime(), id: z.uuid() }));

const nextCursor = listingsCursor.encode({ createdAt: last.createdAt, id: last.id });
const position = listingsCursor.decode(query.cursor); // payload, or null if malformed
```

Cursors are **not secret and not tamper-proof**: they are base64url JSON that anyone can decode and
re-encode. Never put private data in a payload, and treat a decoded payload as untrusted input. It
is validated with your schema; use it only as a keyset position in a parameterized query, never to
skip access checks. `decode` never throws: anything malformed returns `null` (reply 400 with
`validation.cursor.invalid`).

## OpenAPI

Every schema has Zod's Standard JSON Schema converter, which Nest Swagger uses:

```ts
healthResponseSchema['~standard'].jsonSchema.output({ target: 'openapi-3.0' });
```

- Schemas with a meta id (`HealthResponse`, `DependencyCheck`, `Coordinates`, and the enum names
  `UserRole`, `ListingStatus`, `ItemCondition`, `OfferStatus`, `DealMethod`, `OrderStatus`) become
  named components (`$ref` + `definitions`).
- Schemas that **transform** their input have different `input` and `output` JSON Schemas, and
  deliberately have no meta id. Use them for request bodies and queries, not responses:
  - `priceInputRupeesSchema`, `coordinatesQuerySchema` and `paginationQuerySchema` end in a plain
    schema, so `output` mode describes the parsed result (paise integer, numeric `lat`/`lng`,
    integer `limit`).
  - `indianMobileSchema` converts in `input` mode only: Zod cannot describe its transform's output,
    so `output` mode throws.
- `emailSchema` carries `format: 'email'` in both modes.

## Scripts

```sh
pnpm --filter @bholtav/validation build      # tsc → dist/
pnpm --filter @bholtav/validation test       # vitest
pnpm --filter @bholtav/validation typecheck
pnpm --filter @bholtav/validation lint
```
