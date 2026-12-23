import type { z } from 'zod';
import { razorpayErrorFromNetwork, razorpayErrorFromResponse, RazorpayError } from './errors.js';
import {
  DEFAULT_ROUTE_PROFILE,
  type CreateLinkedAccountInput,
  type CreateOrderInput,
  type CreateStakeholderInput,
  type PaymentGateway,
  type PostalAddressInput,
  type RefundPaymentInput,
  type RouteSettlementInput,
} from './gateway.js';
import {
  razorpayLinkedAccountSchema,
  razorpayOrderSchema,
  razorpayPaymentSchema,
  razorpayRefundSchema,
  razorpayRouteProductSchema,
  razorpayStakeholderSchema,
  razorpayTransferCollectionSchema,
  razorpayTransferSchema,
  type RazorpayLinkedAccount,
  type RazorpayOrder,
  type RazorpayPayment,
  type RazorpayRefund,
  type RazorpayRouteProduct,
  type RazorpayStakeholder,
  type RazorpayTransfer,
} from './schemas.js';

export const RAZORPAY_DEFAULT_BASE_URL = 'https://api.razorpay.com';
const DEFAULT_TIMEOUT_MS = 15_000;

export interface RazorpayClientOptions {
  readonly keyId: string;
  readonly keySecret: string;
  /** Default {@link RAZORPAY_DEFAULT_BASE_URL}. */
  readonly baseUrl?: string | undefined;
  /** Per-request timeout. Default 15 s. */
  readonly timeoutMs?: number;
  /** For tests. */
  readonly fetch?: typeof fetch;
}

type HttpMethod = 'GET' | 'POST' | 'PATCH';

const CURRENCY = 'INR';

function segment(id: string): string {
  return encodeURIComponent(id);
}

function addressBody(address: PostalAddressInput) {
  return {
    street1: address.street1,
    ...(address.street2 !== undefined && address.street2 !== ''
      ? { street2: address.street2 }
      : {}),
    city: address.city,
    state: address.state,
    postal_code: address.postalCode,
    country: address.country ?? 'IN',
  };
}

/**
 * Razorpay REST client (Basic auth with the key ID + secret, JSON, timeouts, answers validated
 * with Zod, errors as {@link RazorpayError}). Request bodies are never logged: some carry the
 * seller's PAN and bank account number on their way to Razorpay.
 */
export class RazorpayClient implements PaymentGateway {
  readonly keyId: string;
  private readonly authorization: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: RazorpayClientOptions) {
    if (options.keyId === '' || options.keySecret === '') {
      throw new Error('Razorpay key ID and key secret are required');
    }
    this.keyId = options.keyId;
    this.authorization = `Basic ${Buffer.from(`${options.keyId}:${options.keySecret}`).toString('base64')}`;
    this.baseUrl = (options.baseUrl ?? RAZORPAY_DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetch ?? fetch;
  }

  // Orders -----------------------------------------------------------------------------------

  createOrder(input: CreateOrderInput): Promise<RazorpayOrder> {
    return this.request('POST', '/v1/orders', razorpayOrderSchema, {
      amount: input.amountPaise,
      currency: CURRENCY,
      receipt: input.receipt,
      notes: input.notes,
      transfers: input.transfers.map((transfer) => ({
        account: transfer.account,
        amount: transfer.amountPaise,
        currency: CURRENCY,
        notes: transfer.notes ?? {},
        on_hold: transfer.onHold ? 1 : 0,
      })),
    });
  }

  fetchOrder(razorpayOrderId: string): Promise<RazorpayOrder> {
    return this.request('GET', `/v1/orders/${segment(razorpayOrderId)}`, razorpayOrderSchema);
  }

  // Payments ---------------------------------------------------------------------------------

  fetchPayment(paymentId: string): Promise<RazorpayPayment> {
    return this.request('GET', `/v1/payments/${segment(paymentId)}`, razorpayPaymentSchema);
  }

  capturePayment(paymentId: string, amountPaise: number): Promise<RazorpayPayment> {
    return this.request(
      'POST',
      `/v1/payments/${segment(paymentId)}/capture`,
      razorpayPaymentSchema,
      { amount: amountPaise, currency: CURRENCY },
    );
  }

  async fetchPaymentTransfers(paymentId: string): Promise<RazorpayTransfer[]> {
    const collection = await this.request(
      'GET',
      `/v1/payments/${segment(paymentId)}/transfers`,
      razorpayTransferCollectionSchema,
    );
    return collection.items;
  }

  // Refunds ----------------------------------------------------------------------------------

  refundPayment(paymentId: string, input: RefundPaymentInput): Promise<RazorpayRefund> {
    return this.request('POST', `/v1/payments/${segment(paymentId)}/refund`, razorpayRefundSchema, {
      ...(input.amountPaise !== undefined ? { amount: input.amountPaise } : {}),
      speed: input.speed ?? 'normal',
      notes: input.notes ?? {},
      ...(input.receipt !== undefined ? { receipt: input.receipt } : {}),
      ...(input.reverseAll ? { reverse_all: 1 } : {}),
    });
  }

  fetchRefund(refundId: string): Promise<RazorpayRefund> {
    return this.request('GET', `/v1/refunds/${segment(refundId)}`, razorpayRefundSchema);
  }

  // Route transfers --------------------------------------------------------------------------

  releaseTransfer(transferId: string): Promise<RazorpayTransfer> {
    return this.request('PATCH', `/v1/transfers/${segment(transferId)}`, razorpayTransferSchema, {
      on_hold: 0,
    });
  }

  // Route linked accounts (v2) ---------------------------------------------------------------

  createLinkedAccount(input: CreateLinkedAccountInput): Promise<RazorpayLinkedAccount> {
    return this.request('POST', '/v2/accounts', razorpayLinkedAccountSchema, {
      email: input.email,
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      type: 'route',
      reference_id: input.referenceId,
      legal_business_name: input.legalBusinessName,
      business_type: input.businessType ?? DEFAULT_ROUTE_PROFILE.businessType,
      contact_name: input.contactName,
      profile: {
        category: input.category ?? DEFAULT_ROUTE_PROFILE.category,
        subcategory: input.subcategory ?? DEFAULT_ROUTE_PROFILE.subcategory,
        addresses: { registered: addressBody(input.address) },
      },
    });
  }

  fetchLinkedAccount(accountId: string): Promise<RazorpayLinkedAccount> {
    return this.request('GET', `/v2/accounts/${segment(accountId)}`, razorpayLinkedAccountSchema);
  }

  createStakeholder(
    accountId: string,
    input: CreateStakeholderInput,
  ): Promise<RazorpayStakeholder> {
    const address = addressBody(input.address);
    return this.request(
      'POST',
      `/v2/accounts/${segment(accountId)}/stakeholders`,
      razorpayStakeholderSchema,
      {
        name: input.name,
        email: input.email,
        addresses: {
          residential: {
            street: [address.street1, address.street2].filter(Boolean).join(', '),
            city: address.city,
            state: address.state,
            postal_code: address.postal_code,
            country: address.country,
          },
        },
        kyc: { pan: input.pan },
      },
    );
  }

  requestRouteProduct(accountId: string): Promise<RazorpayRouteProduct> {
    return this.request(
      'POST',
      `/v2/accounts/${segment(accountId)}/products`,
      razorpayRouteProductSchema,
      { product_name: 'route', tnc_accepted: true },
    );
  }

  updateRouteProductSettlement(
    accountId: string,
    productId: string,
    input: RouteSettlementInput,
  ): Promise<RazorpayRouteProduct> {
    return this.request(
      'PATCH',
      `/v2/accounts/${segment(accountId)}/products/${segment(productId)}`,
      razorpayRouteProductSchema,
      {
        settlements: {
          account_number: input.accountNumber,
          ifsc_code: input.ifscCode,
          beneficiary_name: input.beneficiaryName,
        },
        tnc_accepted: true,
      },
    );
  }

  fetchRouteProduct(accountId: string, productId: string): Promise<RazorpayRouteProduct> {
    return this.request(
      'GET',
      `/v2/accounts/${segment(accountId)}/products/${segment(productId)}`,
      razorpayRouteProductSchema,
    );
  }

  // HTTP -------------------------------------------------------------------------------------

  private async request<T>(
    method: HttpMethod,
    path: string,
    schema: z.ZodType<T>,
    body?: unknown,
  ): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          authorization: this.authorization,
          accept: 'application/json',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw razorpayErrorFromNetwork(error);
    }

    let json: unknown = null;
    try {
      const text = await response.text();
      json = text === '' ? null : (JSON.parse(text) as unknown);
    } catch (error) {
      if (response.ok) {
        throw new RazorpayError(
          {
            statusCode: response.status,
            code: 'INVALID_RESPONSE',
            description: 'Razorpay answered with an unreadable body',
            retryable: true,
          },
          { cause: error },
        );
      }
      // Error answers without a JSON body are judged by their status code below.
    }

    if (!response.ok) throw razorpayErrorFromResponse(response.status, json);

    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      // Do not attach the body: it may contain instrument or KYC details.
      throw new RazorpayError({
        statusCode: response.status,
        code: 'INVALID_RESPONSE',
        description: `Unexpected Razorpay answer for ${method} ${path.replace(/\/[^/]+_[A-Za-z0-9]+/g, '/:id')}`,
        retryable: false,
      });
    }
    return parsed.data;
  }
}
