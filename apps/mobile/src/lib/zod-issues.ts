import type { z } from 'zod';

/**
 * First issue message per top-level field (`displayName`, `email`, …). Issue messages from
 * @bholtav/validation are i18n keys; translate them before showing.
 */
export function issueKeysByField(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path.length === 0 ? '' : String(issue.path[0]);
    result[field] ??= issue.message;
  }
  return result;
}
