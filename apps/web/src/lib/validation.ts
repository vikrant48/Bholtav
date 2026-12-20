import type { z } from 'zod';

/** First message key per field path (`displayName`, `defaultLocation.lat`, …). */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.map(String).join('.');
    fields[path] ??= issue.message;
  }
  return fields;
}

/** The first message key of a single-value schema. */
export function firstError(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'validation.invalid';
}
