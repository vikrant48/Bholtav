/** Values of `seller_payout_accounts.status`. */
export const PAYOUT_ACCOUNT_STATUSES = [
  'created',
  'under_review',
  'needs_clarification',
  'activated',
  'suspended',
  'rejected',
] as const;
export type PayoutAccountStatus = (typeof PAYOUT_ACCOUNT_STATUSES)[number];

/**
 * Our payout account status from a Route product `activation_status` (or a `product.route.*` /
 * `account.*` webhook suffix). `undefined` for values we do not know (keep the stored status
 * and log it).
 */
export function payoutStatusFromRazorpay(status: string): PayoutAccountStatus | undefined {
  switch (status) {
    case 'requested':
    case 'created':
      return 'created';
    case 'under_review':
      return 'under_review';
    case 'needs_clarification':
      return 'needs_clarification';
    case 'activated':
      return 'activated';
    case 'suspended':
      return 'suspended';
    case 'rejected':
      return 'rejected';
    default:
      return undefined;
  }
}
