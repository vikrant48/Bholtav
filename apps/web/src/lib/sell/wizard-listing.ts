import type { Media } from '@bholtav/api-client';
import {
  listingDetailsSchema,
  sellStepOfIssuePath,
  SELL_STEPS,
  ValidationMessage,
  writeListingSchema,
  type AttributeDefinition,
  type ListingPatch,
  type SellDraftValues,
  type SellStep,
  type SellWizardListing,
  type SellWizardMedia,
  type ValidationIssue,
} from '@bholtav/validation';

/** Media IDs are compared without case (the API may return another case than sent). */
export function mediaKey(id: string): string {
  return id.toLowerCase();
}

/** Every known media item by ID: the saved listing's plus the ones uploaded in this session. */
export function mediaMap(...lists: readonly (readonly (Media | null)[])[]): Map<string, Media> {
  const map = new Map<string, Media>();
  for (const list of lists) {
    for (const media of list) if (media !== null) map.set(mediaKey(media.id), media);
  }
  return map;
}

function mediaOf(id: string, media: ReadonlyMap<string, Media>): SellWizardMedia {
  // An ID the wizard has no media for was saved earlier and is checked by the server.
  return media.get(mediaKey(id)) ?? { id, status: 'processing' };
}

/** The listing as the wizard's checks see it: the form's values with their media. */
export function wizardListing(
  values: SellDraftValues,
  media: ReadonlyMap<string, Media>,
): SellWizardListing {
  return {
    categoryId: values.categoryId,
    title: values.title,
    description: values.description,
    condition: values.condition,
    details: values.details,
    pricePaise: values.pricePaise,
    minPricePaise: values.minPricePaise,
    location: values.location,
    photos: values.photoIds.map((id) => mediaOf(id, media)),
    video: values.videoId === null ? null : mediaOf(values.videoId, media),
  };
}

/** Message key per field path (`details.ram`, `photoIds.2`); the first issue of a path wins. */
export function issuesToFields(issues: readonly ValidationIssue[]): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of issues) {
    const path = issue.path.map(String).join('.');
    fields[path] ??= issue.message;
  }
  return fields;
}

/** The steps that have issues, in wizard order. */
export function stepsWithIssues(issues: readonly ValidationIssue[]): SellStep[] {
  const steps = new Set(issues.map((issue) => sellStepOfIssuePath(issue.path)));
  return SELL_STEPS.filter((step) => steps.has(step as Exclude<SellStep, 'preview'>));
}

/** The steps of field paths (`details.ram` → details), in wizard order. */
export function stepsOfFieldPaths(paths: readonly string[]): SellStep[] {
  return stepsWithIssues(paths.map((path) => ({ path: path.split('.'), message: '' })));
}

/**
 * Client-side checks before a draft change is sent (the same rules as the API's PATCH): the write
 * schema, the category's fields (when known; a draft may leave required fields empty), and the
 * hidden minimum price against the asking price. Returns a message key per field path.
 */
export function validateListingPatch(
  patch: ListingPatch,
  values: SellDraftValues,
  fields: readonly AttributeDefinition[] | null,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const parsed = writeListingSchema.safeParse(patch);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issue.path.map(String).join('.');
      errors[path === '' ? 'body' : path] ??= issue.message;
    }
  }
  if (patch.details !== undefined && fields !== null) {
    const details = listingDetailsSchema(fields, { partial: true }).safeParse(patch.details);
    if (!details.success) {
      for (const issue of details.error.issues) {
        errors[['details', ...issue.path.map(String)].join('.')] ??= issue.message;
      }
    }
  }
  const { pricePaise, minPricePaise } = values;
  if (pricePaise !== null && minPricePaise !== null && minPricePaise > pricePaise) {
    const paths = ['minPricePaise'];
    // A lower asking price would be refused too: keep both until they fit together.
    if (patch.pricePaise !== undefined) paths.push('pricePaise');
    for (const path of paths) {
      if (!(path in errors)) errors[path] = ValidationMessage.ListingMinPriceAbovePrice;
    }
  }
  return errors;
}
