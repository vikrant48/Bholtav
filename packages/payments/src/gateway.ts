import type {
  RazorpayLinkedAccount,
  RazorpayOrder,
  RazorpayPayment,
  RazorpayRefund,
  RazorpayRouteProduct,
  RazorpayStakeholder,
  RazorpayTransfer,
} from './schemas.js';

/** A Route transfer to a seller's linked account, created when the payment is captured. */
export interface OrderTransferInput {
  /** The seller's linked account (`acc_...`). */
  readonly account: string;
  readonly amountPaise: number;
  /** Hold the money in escrow until we release it (always true for Secure Pay). */
  readonly onHold: boolean;
  readonly notes?: Readonly<Record<string, string>>;
}

export interface CreateOrderInput {
  /** Amount the buyer pays (item price + buyer protection fee), in paise. */
  readonly amountPaise: number;
  /** Our order ID (max 40 characters). */
  readonly receipt: string;
  readonly notes: Readonly<Record<string, string>> & { readonly orderId: string };
  readonly transfers: readonly OrderTransferInput[];
}

export interface RefundPaymentInput {
  /** Omit for a full refund. */
  readonly amountPaise?: number;
  /** Also reverse the Route transfers made from the payment (escrow back to the platform). */
  readonly reverseAll: boolean;
  readonly notes?: Readonly<Record<string, string>>;
  readonly speed?: 'normal' | 'optimum';
  /** Our reference (max 40 characters). */
  readonly receipt?: string;
}

export interface PostalAddressInput {
  readonly street1: string;
  readonly street2?: string | undefined;
  readonly city: string;
  /** State name as Razorpay expects it (e.g. `KARNATAKA`). */
  readonly state: string;
  /** 6-digit PIN code. */
  readonly postalCode: string;
  /** ISO country code. Default `IN`. */
  readonly country?: string;
}

export interface CreateLinkedAccountInput {
  readonly email: string;
  /** The seller's verified phone number, when Razorpay requires one (sent to Razorpay only). */
  readonly phone?: string | undefined;
  /** Our reference (the seller's user ID). */
  readonly referenceId: string;
  readonly legalBusinessName: string;
  readonly contactName: string;
  /** Private sellers are `individual`. */
  readonly businessType?: string;
  /** Razorpay business category. Defaults in {@link DEFAULT_ROUTE_PROFILE}. */
  readonly category?: string;
  readonly subcategory?: string;
  readonly address: PostalAddressInput;
}

export interface CreateStakeholderInput {
  readonly name: string;
  readonly email: string;
  /** Full PAN: passed to Razorpay only, never stored or logged. */
  readonly pan: string;
  readonly address: PostalAddressInput;
}

export interface RouteSettlementInput {
  /** Full bank account number: passed to Razorpay only, never stored or logged. */
  readonly accountNumber: string;
  readonly ifscCode: string;
  readonly beneficiaryName: string;
}

/**
 * Razorpay business category of a private seller's linked account.
 * TODO(Step 24): confirm category/subcategory with Razorpay during live activation.
 */
export const DEFAULT_ROUTE_PROFILE = {
  businessType: 'individual',
  category: 'ecommerce',
  subcategory: 'ecommerce_marketplace',
} as const;

/**
 * The payment provider operations the API and the worker use. {@link RazorpayClient} is the
 * production implementation; tests inject their own implementation from test code only.
 */
export interface PaymentGateway {
  /** The public key ID handed to Razorpay Checkout. */
  readonly keyId: string;

  createOrder(input: CreateOrderInput): Promise<RazorpayOrder>;
  fetchOrder(razorpayOrderId: string): Promise<RazorpayOrder>;

  fetchPayment(paymentId: string): Promise<RazorpayPayment>;
  capturePayment(paymentId: string, amountPaise: number): Promise<RazorpayPayment>;
  fetchPaymentTransfers(paymentId: string): Promise<RazorpayTransfer[]>;

  refundPayment(paymentId: string, input: RefundPaymentInput): Promise<RazorpayRefund>;
  fetchRefund(refundId: string): Promise<RazorpayRefund>;

  /** Releases an escrow transfer to the seller (`on_hold` off). */
  releaseTransfer(transferId: string): Promise<RazorpayTransfer>;

  createLinkedAccount(input: CreateLinkedAccountInput): Promise<RazorpayLinkedAccount>;
  fetchLinkedAccount(accountId: string): Promise<RazorpayLinkedAccount>;
  createStakeholder(accountId: string, input: CreateStakeholderInput): Promise<RazorpayStakeholder>;
  /** Requests the Route product for a linked account (terms accepted). */
  requestRouteProduct(accountId: string): Promise<RazorpayRouteProduct>;
  updateRouteProductSettlement(
    accountId: string,
    productId: string,
    input: RouteSettlementInput,
  ): Promise<RazorpayRouteProduct>;
  fetchRouteProduct(accountId: string, productId: string): Promise<RazorpayRouteProduct>;
}
