import { Injectable } from '@nestjs/common';
import type {
  AdminAuditLogsPage,
  AdminAuditLogsQuery,
  AdminEscrowPage,
  AdminPaymentFailuresPage,
  AdminPayoutAccountsPage,
  AdminPayoutAccountsQuery,
  AdminReport,
  AdminReportsPage,
  AdminReportsQuery,
  paginationQuerySchema,
} from '@bholtav/validation';
import type { z } from 'zod';
import { decodeTimeCursor, timePage, toDate, toIso, toNumber } from '../rows.js';
import { toAuditLogEntry } from '../users/admin-users.service.js';
import { AdminListsRepository, type ReportListRow } from './admin-lists.repository.js';

type PaginationQuery = z.output<typeof paginationQuerySchema>;

function toAdminReport(row: ReportListRow): AdminReport {
  return {
    id: row.id,
    status: row.status as AdminReport['status'],
    reason: row.reason as AdminReport['reason'],
    description: row.description,
    targetType: row.target_type as AdminReport['targetType'],
    reporter: { id: row.reporter_id, displayName: row.reporter_name },
    reportedUser: { id: row.reported_user_id, displayName: row.reported_name },
    listing:
      row.listing_id === null || row.listing_status === null
        ? null
        : {
            id: row.listing_id,
            title: row.listing_title,
            status: row.listing_status as NonNullable<AdminReport['listing']>['status'],
          },
    caseId: row.case_id,
    createdAt: toDate(row.created_at).toISOString(),
    resolvedAt: toIso(row.resolved_at),
  };
}

/** Field names only: Razorpay's clarification requests (`[{ field, reason }]`). */
function requirementsOf(value: unknown): { field: string; reason: string | null }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return [];
    const { field, reason } = item as { field?: unknown; reason?: unknown };
    return typeof field === 'string'
      ? [{ field, reason: typeof reason === 'string' ? reason : null }]
      : [];
  });
}

/**
 * Read-only admin lists (Step 20). Moderators and admins: reports. Admins only: payout accounts
 * (masked: last 4 of PAN and bank account), orders in escrow, failed releases / refunds, the audit
 * log. Validated by the response schemas, which drop anything else.
 */
@Injectable()
export class AdminListsService {
  constructor(private readonly repository: AdminListsRepository) {}

  async reports(query: AdminReportsQuery): Promise<AdminReportsPage> {
    const rows = await this.repository.reports(
      query,
      decodeTimeCursor(query.cursor),
      query.limit + 1,
    );
    return timePage(rows, query.limit, (row) => ({ t: row.exact, id: row.id }), toAdminReport);
  }

  async payoutAccounts(query: AdminPayoutAccountsQuery): Promise<AdminPayoutAccountsPage> {
    const rows = await this.repository.payoutAccounts(
      query,
      decodeTimeCursor(query.cursor),
      query.limit + 1,
    );
    return timePage(
      rows,
      query.limit,
      (row) => ({ t: row.exact, id: row.user_id }),
      (row) => ({
        userId: row.user_id,
        displayName: row.display_name,
        status: row.status as AdminPayoutAccountsPage['items'][number]['status'],
        legalName: row.legal_name,
        panLast4: row.pan_last4,
        bankAccountLast4: row.bank_account_last4,
        ifsc: row.ifsc,
        securePayEnabled: row.secure_pay_enabled,
        razorpayAccountId: row.razorpay_account_id,
        requirements: requirementsOf(row.requirements),
        createdAt: toDate(row.created_at).toISOString(),
        updatedAt: toDate(row.updated_at).toISOString(),
      }),
    );
  }

  async escrow(query: PaginationQuery): Promise<AdminEscrowPage> {
    const rows = await this.repository.escrow(decodeTimeCursor(query.cursor), query.limit + 1);
    return timePage(
      rows,
      query.limit,
      (row) => ({ t: row.exact, id: row.id }),
      (row) => ({
        orderId: row.id,
        status: row.status,
        listing: { id: row.listing_id, title: row.listing_title },
        buyerId: row.buyer_id,
        sellerId: row.seller_id,
        pricePaise: Number(row.price_paise),
        totalPaise: Number(row.total_paise),
        paidAt: toDate(row.paid_at).toISOString(),
        handedOverAt: toIso(row.handed_over_at),
        handoverDeadlineAt: toIso(row.handover_deadline_at),
        releaseAt: row.status === 'disputed' ? null : toIso(row.release_at),
      }),
    );
  }

  async paymentFailures(query: PaginationQuery): Promise<AdminPaymentFailuresPage> {
    const rows = await this.repository.paymentFailures(
      decodeTimeCursor(query.cursor),
      query.limit + 1,
    );
    return timePage(
      rows,
      query.limit,
      (row) => ({ t: row.exact, id: row.id }),
      (row) => ({
        id: row.id,
        kind: row.kind,
        orderId: row.order_id,
        userId: row.user_id,
        amountPaise: toNumber(row.amount_paise),
        status: row.status,
        errorCode: row.error_code,
        createdAt: toDate(row.created_at).toISOString(),
      }),
    );
  }

  async auditLogs(query: AdminAuditLogsQuery): Promise<AdminAuditLogsPage> {
    const rows = await this.repository.auditLogs(
      query,
      decodeTimeCursor(query.cursor),
      query.limit + 1,
    );
    return timePage(rows, query.limit, (row) => ({ t: row.exact, id: row.id }), toAuditLogEntry);
  }
}
