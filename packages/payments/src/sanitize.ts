export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/**
 * Keys removed (at any depth) before a Razorpay payload is stored in `payment_events.details`:
 * payment instruments (card, UPI VPA, bank account, wallet tokens), contact details (email,
 * phone), KYC (PAN, names, addresses) and free-form notes.
 */
export const SENSITIVE_RAZORPAY_KEYS: ReadonlySet<string> = new Set([
  'card',
  'card_id',
  'token',
  'token_id',
  'vpa',
  'upi',
  'email',
  'contact',
  'phone',
  'bank_account',
  'account_number',
  'beneficiary_name',
  'ifsc_code',
  'settlements',
  'pan',
  'kyc',
  'legal_info',
  'addresses',
  'name',
  'contact_name',
  'legal_business_name',
  'customer_details',
  'notes',
  'linked_account_notes',
]);

const MAX_DEPTH = 8;
const MAX_ARRAY_ITEMS = 50;
const MAX_STRING_LENGTH = 500;

function sanitizeValue(value: unknown, depth: number): JsonValue | undefined {
  if (value === null) return null;
  switch (typeof value) {
    case 'string':
      return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
    case 'number':
      return Number.isFinite(value) ? value : null;
    case 'boolean':
      return value;
    case 'object':
      break;
    default:
      return undefined;
  }
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (Array.isArray(value)) {
    const items: JsonValue[] = [];
    for (const item of value.slice(0, MAX_ARRAY_ITEMS) as unknown[]) {
      const sanitized = sanitizeValue(item, depth + 1);
      if (sanitized !== undefined) items.push(sanitized);
    }
    return items;
  }
  const result: { [key: string]: JsonValue } = {};
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_RAZORPAY_KEYS.has(key.toLowerCase())) continue;
    const sanitized = sanitizeValue(item, depth + 1);
    if (sanitized !== undefined) result[key] = sanitized;
  }
  return result;
}

/**
 * A copy of a Razorpay entity or webhook payload that is safe to keep in the payment log: the
 * {@link SENSITIVE_RAZORPAY_KEYS} are removed at any depth, long strings and arrays are cut.
 * Non-objects give `{}`.
 */
export function sanitizeRazorpayPayload(payload: unknown): { [key: string]: JsonValue } {
  const sanitized = sanitizeValue(payload, 0);
  return typeof sanitized === 'object' && sanitized !== null && !Array.isArray(sanitized)
    ? sanitized
    : {};
}
