import { z } from 'zod';

/**
 * Zod schemas of the Razorpay entities we read. Objects keep only the fields listed here (Zod
 * strips the rest), so instrument details, contact details, KYC data and settlement bank
 * details in Razorpay's answers never reach our code.
 */

/** Razorpay answers `notes` as an object, or `[]` when empty. Values are strings or numbers. */
const notesSchema = z
  .union([z.record(z.string(), z.unknown()), z.array(z.unknown())])
  .nullish()
  .transform((notes): Record<string, string> => {
    if (notes === null || notes === undefined || Array.isArray(notes)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(notes)) {
      if (typeof value === 'string') result[key] = value;
      else if (typeof value === 'number' || typeof value === 'boolean') result[key] = String(value);
    }
    return result;
  });

export const RAZORPAY_ORDER_STATUSES = ['created', 'attempted', 'paid'] as const;
export const razorpayOrderSchema = z.object({
  id: z.string().startsWith('order_'),
  entity: z.literal('order'),
  amount: z.number().int(),
  amount_paid: z.number().int(),
  amount_due: z.number().int(),
  currency: z.string(),
  receipt: z.string().nullish(),
  status: z.enum(RAZORPAY_ORDER_STATUSES),
  attempts: z.number().int().optional(),
  notes: notesSchema,
  created_at: z.number().int(),
});
export type RazorpayOrder = z.infer<typeof razorpayOrderSchema>;

export const RAZORPAY_PAYMENT_STATUSES = [
  'created',
  'authorized',
  'captured',
  'refunded',
  'failed',
] as const;
export type RazorpayPaymentStatus = (typeof RAZORPAY_PAYMENT_STATUSES)[number];
export const razorpayPaymentSchema = z.object({
  id: z.string().startsWith('pay_'),
  entity: z.literal('payment'),
  amount: z.number().int(),
  currency: z.string(),
  status: z.enum(RAZORPAY_PAYMENT_STATUSES),
  order_id: z.string().nullish(),
  /** card, upi, netbanking, wallet, emi... (the method name only, no instrument details). */
  method: z.string().nullish(),
  captured: z.boolean().nullish(),
  amount_refunded: z.number().int().nullish(),
  refund_status: z.string().nullish(),
  error_code: z.string().nullish(),
  error_description: z.string().nullish(),
  error_reason: z.string().nullish(),
  error_source: z.string().nullish(),
  error_step: z.string().nullish(),
  created_at: z.number().int(),
});
export type RazorpayPayment = z.infer<typeof razorpayPaymentSchema>;

export const RAZORPAY_REFUND_STATUSES = ['pending', 'processed', 'failed'] as const;
export type RazorpayRefundStatus = (typeof RAZORPAY_REFUND_STATUSES)[number];
export const razorpayRefundSchema = z.object({
  id: z.string().startsWith('rfnd_'),
  entity: z.literal('refund'),
  amount: z.number().int(),
  currency: z.string(),
  payment_id: z.string(),
  receipt: z.string().nullish(),
  status: z.enum(RAZORPAY_REFUND_STATUSES),
  speed_requested: z.string().nullish(),
  speed_processed: z.string().nullish(),
  notes: notesSchema,
  created_at: z.number().int(),
});
export type RazorpayRefund = z.infer<typeof razorpayRefundSchema>;

/** created, pending, processed, failed, reversed, partially_reversed (kept open: new values). */
export const razorpayTransferSchema = z.object({
  id: z.string().startsWith('trf_'),
  entity: z.literal('transfer'),
  status: z.string(),
  /** The payment (or order) the transfer comes from. */
  source: z.string().nullish(),
  /** The linked account (`acc_...`). */
  recipient: z.string().nullish(),
  amount: z.number().int(),
  currency: z.string(),
  on_hold: z.boolean().nullish(),
  on_hold_until: z.number().int().nullish(),
  processed_at: z.number().int().nullish(),
  recipient_settlement_id: z.string().nullish(),
  error: z
    .object({
      code: z.string().nullish(),
      description: z.string().nullish(),
      reason: z.string().nullish(),
    })
    .nullish(),
  notes: notesSchema,
  created_at: z.number().int(),
});
export type RazorpayTransfer = z.infer<typeof razorpayTransferSchema>;

export const razorpayTransferCollectionSchema = z.object({
  entity: z.literal('collection'),
  count: z.number().int(),
  items: z.array(razorpayTransferSchema),
});

/** A Route linked account (v2 accounts API). Contact and legal details are not kept. */
export const razorpayLinkedAccountSchema = z.object({
  id: z.string().startsWith('acc_'),
  type: z.string().nullish(),
  /** created, activated, suspended, ... */
  status: z.string().nullish(),
  reference_id: z.string().nullish(),
  created_at: z.number().int().nullish(),
});
export type RazorpayLinkedAccount = z.infer<typeof razorpayLinkedAccountSchema>;

/** A stakeholder of a linked account. Its name, PAN and addresses are not kept. */
export const razorpayStakeholderSchema = z.object({
  id: z.string().startsWith('sth_'),
  entity: z.literal('stakeholder').optional(),
});
export type RazorpayStakeholder = z.infer<typeof razorpayStakeholderSchema>;

/** A field Razorpay needs (again) before it activates a product. No values, only references. */
export const razorpayRequirementSchema = z.object({
  field_reference: z.string().nullish(),
  resolution_url: z.string().nullish(),
  status: z.string().nullish(),
  reason_code: z.string().nullish(),
});
export type RazorpayRequirement = z.infer<typeof razorpayRequirementSchema>;

/** requested, needs_clarification, under_review, activated, suspended (kept open). */
export const razorpayRouteProductSchema = z.object({
  id: z.string().startsWith('acc_prd_'),
  product_name: z.string().nullish(),
  activation_status: z.string(),
  account_id: z.string().nullish(),
  requirements: z.array(razorpayRequirementSchema).nullish(),
  // requested_configuration / active_configuration hold the settlement bank details: not kept.
});
export type RazorpayRouteProduct = z.infer<typeof razorpayRouteProductSchema>;
