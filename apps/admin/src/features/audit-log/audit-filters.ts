import { adminAuditLogsQuerySchema } from '@bholtav/validation';

/** The audit log filters as typed in the form. */
export interface AuditFilters {
  readonly actorUserId: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
}

export const EMPTY_AUDIT_FILTERS: AuditFilters = {
  actorUserId: '',
  action: '',
  entityType: '',
  entityId: '',
};

const filterSchema = adminAuditLogsQuerySchema.pick({
  actorUserId: true,
  action: true,
  entityType: true,
  entityId: true,
});

export type AuditQuery = Partial<Record<keyof AuditFilters, string>>;

/**
 * The query to send (empty filters left out), validated with the API's schema, or the names of the
 * invalid filters.
 */
export function auditQuery(
  filters: AuditFilters,
):
  | { readonly ok: true; readonly query: AuditQuery }
  | { readonly ok: false; readonly invalid: string[] } {
  const input: AuditQuery = {};
  for (const [key, value] of Object.entries(filters) as [keyof AuditFilters, string][]) {
    const trimmed = value.trim();
    if (trimmed !== '') input[key] = trimmed;
  }
  const result = filterSchema.safeParse(input);
  if (result.success) return { ok: true, query: input };
  return {
    ok: false,
    invalid: [...new Set(result.error.issues.map((issue) => String(issue.path[0])))],
  };
}

/** Filters from the page URL (`/audit-log?entityId=…`), e.g. linked from a user's page. */
export function filtersFromSearchParams(
  params: Readonly<Record<string, string | string[] | undefined>>,
): AuditFilters {
  const read = (key: keyof AuditFilters): string => {
    const value = params[key];
    return typeof value === 'string' ? value : '';
  };
  return {
    actorUserId: read('actorUserId'),
    action: read('action'),
    entityType: read('entityType'),
    entityId: read('entityId'),
  };
}
