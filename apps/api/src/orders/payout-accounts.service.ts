import { Injectable, Logger } from '@nestjs/common';
import { enqueuePayoutAccountEvent, type SellerPayoutAccount } from '@bholtav/db';
import {
  type PostalAddressInput,
  payoutStatusFromRazorpay,
  type RazorpayRouteProduct,
} from '@bholtav/payments';
import {
  canResubmitPayoutAccount,
  type CreatePayoutAccountRequest,
  lastFour,
  OrderErrorCode,
  type PayoutAccount,
  type UpdatePayoutSettingsRequest,
} from '@bholtav/validation';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { OrderLifecycle } from './order-lifecycle.service.js';
import { OrderPaymentsService } from './order-payments.service.js';
import { PAYOUT_WRITE_LIMIT } from './orders.constants.js';
import { orderError, orderErrorFromDatabase, providerError } from './orders.errors.js';
import { toPayoutAccountView } from './orders.view.js';
import { requirementsOf } from './razorpay-webhook.service.js';

/**
 * The seller's payout account for Secure Pay (brief §8.3; user decision: in-app KYC form sent to
 * the Razorpay Route API). Owner only (`/v1/me/payout-account`).
 *
 * Creating one: linked account (v2 accounts API) → stakeholder (PAN) → Route product → settlement
 * bank details. Each Razorpay ID is saved as soon as it exists, so a failed step can be retried by
 * sending the form again (it continues where it stopped). The full PAN and bank account number are
 * passed to Razorpay only: never stored, logged or returned (we keep the last 4 characters).
 */
@Injectable()
export class PayoutAccountsService {
  private readonly logger = new Logger(PayoutAccountsService.name);

  constructor(
    private readonly lifecycle: OrderLifecycle,
    private readonly payments: OrderPaymentsService,
    private readonly limiter: RateLimiter,
  ) {}

  private get orders() {
    return this.lifecycle.orders;
  }

  async get(userId: string): Promise<PayoutAccount> {
    const row = await this.orders.findPayoutAccount(this.orders.primary, userId);
    if (row === undefined) throw orderError(OrderErrorCode.PayoutNotFound);
    return toPayoutAccountView(row);
  }

  async create(userId: string, input: CreatePayoutAccountRequest): Promise<PayoutAccount> {
    const gateway = this.payments.requireGateway();
    await this.limiter.consume('user:payout-write', userId, PAYOUT_WRITE_LIMIT);
    const primary = this.orders.primary;
    let row = await this.orders.findPayoutAccount(primary, userId);
    if (row !== undefined && row.razorpayProductId !== null) {
      // Step 20: Razorpay asked for details to be clarified: the form may be sent again.
      if (canResubmitPayoutAccount(row.status)) return this.resubmit(row, input);
      throw orderError(OrderErrorCode.PayoutAlreadyExists);
    }

    const masked = {
      legalName: input.legalName,
      email: input.email,
      panLast4: lastFour(input.pan),
      bankAccountLast4: lastFour(input.bankAccountNumber),
      ifsc: input.ifsc,
    };
    const address: PostalAddressInput = {
      street1: input.addressLine1,
      street2: input.addressLine2,
      city: input.city,
      state: input.state,
      postalCode: input.postalCode,
      country: 'IN',
    };

    try {
      // 1. Linked account (saved at once: the next steps can be retried).
      if (row === undefined) {
        const phone = await this.orders.verifiedPhone(primary, userId);
        const account = await this.kyc(() =>
          gateway.createLinkedAccount({
            email: input.email,
            phone: phone?.replace(/^\+91/, ''),
            referenceId: userId.replaceAll('-', '').slice(0, 20),
            legalBusinessName: input.legalName,
            contactName: input.legalName,
            address,
          }),
        );
        row = await this.orders.insertPayoutAccount(primary, {
          userId,
          razorpayAccountId: account.id,
          status: 'created',
          ...masked,
        });
        await this.lifecycle.logPayment(primary, {
          userId,
          kind: 'account_created',
          status: 'created',
          details: { accountId: account.id },
        });
      } else {
        row = await this.orders.updatePayoutAccount(primary, userId, masked);
      }
      const accountId = row.razorpayAccountId;
      if (accountId === null) throw orderError(OrderErrorCode.PayoutProviderError);

      // 2. Stakeholder (the seller, with the PAN).
      if (row.razorpayStakeholderId === null) {
        const stakeholder = await this.kyc(() =>
          gateway.createStakeholder(accountId, {
            name: input.legalName,
            email: input.email,
            pan: input.pan,
            address,
          }),
        );
        row = await this.orders.updatePayoutAccount(primary, userId, {
          razorpayStakeholderId: stakeholder.id,
        });
      }

      // 3 + 4. Route product with the settlement bank account. The product ID is saved only once
      // the bank account is set, so an unfinished account can be completed by sending the form again.
      const requested = await this.kyc(() => gateway.requestRouteProduct(accountId));
      const product = await this.kyc(() =>
        gateway.updateRouteProductSettlement(accountId, requested.id, {
          accountNumber: input.bankAccountNumber,
          ifscCode: input.ifsc,
          beneficiaryName: input.beneficiaryName,
        }),
      );
      row = await this.applyProduct(row, product);
      row = await this.orders.updatePayoutAccount(primary, userId, {
        razorpayProductId: product.id,
      });
    } catch (error) {
      // Never log the request: it holds the PAN and the bank account number.
      throw orderErrorFromDatabase(error) ?? error;
    }
    return toPayoutAccountView(row);
  }

  /**
   * The KYC form sent again while the account `needs_clarification` (Step 20): the masked details
   * are updated and the settlement bank account is sent to the Route product again, which asks
   * Razorpay to review the account again; the status comes back from Razorpay (and webhooks).
   * TODO(Step 21): also update the linked account and stakeholder (name, PAN, address) once the
   * payment gateway has those Razorpay update calls; today only the bank details are re-sent.
   */
  private async resubmit(
    current: SellerPayoutAccount,
    input: CreatePayoutAccountRequest,
  ): Promise<PayoutAccount> {
    const gateway = this.payments.requireGateway();
    const accountId = current.razorpayAccountId;
    const productId = current.razorpayProductId;
    if (accountId === null || productId === null) {
      throw orderError(OrderErrorCode.PayoutProviderError);
    }
    try {
      const row = await this.orders.updatePayoutAccount(this.orders.primary, current.userId, {
        legalName: input.legalName,
        email: input.email,
        panLast4: lastFour(input.pan),
        bankAccountLast4: lastFour(input.bankAccountNumber),
        ifsc: input.ifsc,
      });
      const product = await this.kyc(() =>
        gateway.updateRouteProductSettlement(accountId, productId, {
          accountNumber: input.bankAccountNumber,
          ifscCode: input.ifsc,
          beneficiaryName: input.beneficiaryName,
        }),
      );
      await this.lifecycle.logPayment(this.orders.primary, {
        userId: current.userId,
        kind: 'account_status_changed',
        status: current.status,
        details: { resubmitted: true },
      });
      return toPayoutAccountView(await this.applyProduct(row, product));
    } catch (error) {
      // Never log the request: it holds the PAN and the bank account number.
      throw orderErrorFromDatabase(error) ?? error;
    }
  }

  /** The seller's Secure Pay switch: on only while the account is activated. */
  async update(userId: string, input: UpdatePayoutSettingsRequest): Promise<PayoutAccount> {
    const row = await this.orders.primary.transaction(async (tx) => {
      const current = await this.orders.lockPayoutAccount(tx, userId);
      if (current === undefined) throw orderError(OrderErrorCode.PayoutNotFound);
      if (input.securePayEnabled && current.status !== 'activated') {
        throw orderError(OrderErrorCode.PayoutNotActivated);
      }
      return this.orders.updatePayoutAccount(tx, userId, {
        securePayEnabled: input.securePayEnabled,
      });
    });
    return toPayoutAccountView(row);
  }

  /** Reads the Route product's status from Razorpay (webhooks normally keep it current). */
  async refresh(userId: string): Promise<PayoutAccount> {
    const gateway = this.payments.requireGateway();
    await this.limiter.consume('user:payout-write', userId, PAYOUT_WRITE_LIMIT);
    const row = await this.orders.findPayoutAccount(this.orders.primary, userId);
    if (row === undefined) throw orderError(OrderErrorCode.PayoutNotFound);
    const accountId = row.razorpayAccountId;
    const productId = row.razorpayProductId;
    if (accountId === null || productId === null) return toPayoutAccountView(row);
    let product: RazorpayRouteProduct;
    try {
      product = await gateway.fetchRouteProduct(accountId, productId);
    } catch (error) {
      throw providerError(error);
    }
    return toPayoutAccountView(await this.applyProduct(row, product));
  }

  /** Stores the product's status and clarification fields; records the change. */
  private async applyProduct(
    row: SellerPayoutAccount,
    product: RazorpayRouteProduct,
  ): Promise<SellerPayoutAccount> {
    const status = payoutStatusFromRazorpay(product.activation_status);
    if (status === undefined) {
      this.logger.warn(`Unknown Route product status ${product.activation_status}`);
      return row;
    }
    return this.orders.primary.transaction(async (tx) => {
      const updated = await this.orders.updatePayoutAccount(tx, row.userId, {
        status,
        requirements: status === 'needs_clarification' ? requirementsOf(product) : null,
      });
      if (row.status !== status) {
        await enqueuePayoutAccountEvent(tx, {
          userId: row.userId,
          status,
          previousStatus: row.status,
        });
        await this.lifecycle.logPayment(tx, {
          userId: row.userId,
          kind: 'account_status_changed',
          status,
          details: { previousStatus: row.status },
        });
      }
      return updated;
    });
  }

  /** A KYC call to Razorpay: refused details → 400 `payout.invalid_details`, else 502. */
  private async kyc<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      throw providerError(error, { kyc: true });
    }
  }
}
