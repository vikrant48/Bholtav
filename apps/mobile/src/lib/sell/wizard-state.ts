import type { MyListing } from '@bholtav/api-client';
import {
  type AttributeDefinition,
  type AttributeValue,
  type ListingPatch,
  listingDetailsSchema,
  type SellDraftValues,
  sellDraftValuesOf,
  type SellStep,
  sellStepOfIssuePath,
  type SellWizardListing,
  type SellWizardMedia,
  ValidationMessage,
  writeListingSchema,
} from '@bholtav/validation';

/** A problem with one field: its path (as in API validation errors) and a message key. */
export interface FieldIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

/** The seller's unsaved edits, on top of the listing as last saved. */
export type SellEdits = Partial<SellDraftValues>;

/** What the wizard shows: the saved listing with the edits applied. */
export function currentValues(listing: MyListing, edits: SellEdits): SellDraftValues {
  return { ...sellDraftValuesOf(listing), ...edits };
}

/** The listing as the wizard's checks (`sellStepIssues`) see it. */
export function wizardListing(
  values: SellDraftValues,
  photos: readonly SellWizardMedia[],
  video: SellWizardMedia | null,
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
    photos,
    video,
  };
}

function issuePath(path: readonly PropertyKey[]): (string | number)[] {
  return path.filter((part): part is string | number => typeof part !== 'symbol');
}

/**
 * Splits a PATCH into what can be sent and the issues of the rest (checked with the shared Zod
 * schemas, like the API does). A field with a problem stays unsent, so one wrong field never
 * blocks saving the others; its issue is shown next to it.
 */
export function splitValidPatch(
  patch: ListingPatch,
  values: SellDraftValues,
  fields: readonly AttributeDefinition[] | undefined,
): { valid: ListingPatch; issues: FieldIssue[] } {
  const issues: FieldIssue[] = [];
  const invalid = new Set<string>();
  let wholePatchInvalid = false;

  const parsed = writeListingSchema.safeParse(patch);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issuePath(issue.path);
      issues.push({ path, message: issue.message });
      const field = path[0];
      if (typeof field === 'string') invalid.add(field);
      else wholePatchInvalid = true;
    }
  }

  if (patch.details !== undefined && fields !== undefined && !invalid.has('details')) {
    const details = listingDetailsSchema(fields, { partial: true }).safeParse(patch.details);
    if (!details.success) {
      invalid.add('details');
      for (const issue of details.error.issues) {
        issues.push({ path: ['details', ...issuePath(issue.path)], message: issue.message });
      }
    }
  }

  // The minimum is compared with the asking price as it will be after saving.
  const touchesPrice = 'pricePaise' in patch || 'minPricePaise' in patch;
  if (
    touchesPrice &&
    values.pricePaise !== null &&
    values.minPricePaise !== null &&
    values.minPricePaise > values.pricePaise &&
    !invalid.has('minPricePaise')
  ) {
    invalid.add('minPricePaise');
    invalid.add('pricePaise');
    issues.push({ path: ['minPricePaise'], message: ValidationMessage.ListingMinPriceAbovePrice });
  }

  if (wholePatchInvalid) return { valid: {}, issues };
  const valid = Object.fromEntries(
    Object.entries(patch).filter(([field]) => !invalid.has(field)),
  ) as ListingPatch;
  return { valid, issues };
}

/** `path` as one string: `title`, `details.ram`, `photoIds.2`. */
export function pathKey(path: readonly (string | number)[]): string {
  return path.map(String).join('.');
}

/** First message key per path. */
export function issuesByPath(issues: readonly FieldIssue[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of issues) result[pathKey(issue.path)] ??= issue.message;
  return result;
}

/**
 * Replaces the errors of the `fields` just saved (or checked) with `issues`; errors of other
 * fields stay.
 */
export function replaceFieldErrors(
  current: Readonly<Record<string, string>>,
  fields: readonly string[],
  issues: readonly FieldIssue[],
): Record<string, string> {
  const touched = new Set(fields);
  const next: Record<string, string> = {};
  for (const [path, message] of Object.entries(current)) {
    const field = path.split('.')[0] ?? path;
    if (!touched.has(field)) next[path] = message;
  }
  return { ...next, ...issuesByPath(issues) };
}

/** Issue paths from an API validation error body (`fields` of readApiError), as paths. */
export function issuesFromFieldMap(fields: Readonly<Record<string, string>>): FieldIssue[] {
  return Object.entries(fields).map(([path, message]) => ({
    path: path === '' ? [] : path.split('.'),
    message,
  }));
}

/** Issues grouped by the step where they are fixed (issues no step edits are left out). */
export function issuesByStep(
  issues: readonly FieldIssue[],
): Map<Exclude<SellStep, 'preview'>, FieldIssue[]> {
  const result = new Map<Exclude<SellStep, 'preview'>, FieldIssue[]>();
  for (const issue of issues) {
    const step = sellStepOfIssuePath(issue.path);
    if (step === null) continue;
    const list = result.get(step) ?? [];
    list.push(issue);
    result.set(step, list);
  }
  return result;
}

/** Details with one field changed; `undefined` removes the field ("not filled in"). */
export function withDetail(
  details: Readonly<Record<string, AttributeValue>>,
  key: string,
  value: AttributeValue | undefined,
): Record<string, AttributeValue> {
  const { [key]: _previous, ...rest } = details;
  return value === undefined ? rest : { ...rest, [key]: value };
}
