import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  type HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { RazorpayError } from '@bholtav/payments';
import { OrderErrorCode } from '@bholtav/validation';
import { postgresErrorOf } from '../offers/offers.errors.js';

/**
 * The HTTP error of an order code (the body's `message` is the code; clients translate it):
 * - 404: no such order / ticket / payout account (or not yours), unknown checkout link;
 * - 403: the caller's side can never do this;
 * - 400: the payment proof is wrong (signature, payment of another order or amount), invalid KYC;
 * - 409: everything that depends on the current state;
 * - 502: Razorpay failed; 503: Razorpay is not configured.
 */
export function orderError(code: OrderErrorCode): HttpException {
  switch (code) {
    case OrderErrorCode.NotFound:
    case OrderErrorCode.CheckoutTokenInvalid:
    case OrderErrorCode.PayoutNotFound:
    case OrderErrorCode.SupportTicketNotFound:
      return new NotFoundException(code);
    case OrderErrorCode.NotAllowed:
      return new ForbiddenException(code);
    case OrderErrorCode.SignatureInvalid:
    case OrderErrorCode.PaymentMismatch:
    case OrderErrorCode.PayoutInvalidDetails:
      return new BadRequestException(code);
    case OrderErrorCode.InvalidState:
    case OrderErrorCode.ListingUnavailable:
    case OrderErrorCode.ListingReserved:
    case OrderErrorCode.AlreadyOpen:
    case OrderErrorCode.OwnListing:
    case OrderErrorCode.SecurePayUnavailable:
    case OrderErrorCode.PaymentDeadlinePassed:
    case OrderErrorCode.RelistNotAllowed:
    case OrderErrorCode.OpenOrdersExist:
    case OrderErrorCode.PayoutAlreadyExists:
    case OrderErrorCode.PayoutNotActivated:
    case OrderErrorCode.SupportTicketOpen:
      return new ConflictException(code);
    case OrderErrorCode.PayoutProviderError:
      return new BadGatewayException(code);
    case OrderErrorCode.PaymentsUnavailable:
      return new ServiceUnavailableException(code);
  }
}

/**
 * A Razorpay failure as an API error: refused input on the KYC endpoints becomes
 * `payout.invalid_details` (400), everything else `payout.provider_error` (502). Razorpay's own
 * description is for logs only.
 */
export function providerError(error: unknown, options: { kyc?: boolean } = {}): HttpException {
  if (
    options.kyc === true &&
    error instanceof RazorpayError &&
    error.statusCode === 400 &&
    error.code === 'BAD_REQUEST_ERROR'
  ) {
    return orderError(OrderErrorCode.PayoutInvalidDetails);
  }
  return orderError(OrderErrorCode.PayoutProviderError);
}

/**
 * The order error a database constraint stands for, when a concurrent change got there first
 * despite the checks under lock (defence in depth): undefined for anything else (a bug: 500).
 */
export function orderErrorFromDatabase(error: unknown): HttpException | undefined {
  const postgres = postgresErrorOf(error);
  if (postgres === undefined) return undefined;
  switch (postgres.constraint) {
    case 'orders_open_listing_key':
    case 'orders_reservation_key':
      return orderError(OrderErrorCode.AlreadyOpen);
    case 'reservations_active_listing_key':
      return orderError(OrderErrorCode.ListingReserved);
    case 'support_tickets_open_order_key':
      return orderError(OrderErrorCode.SupportTicketOpen);
    case 'seller_payout_accounts_pkey':
    case 'seller_payout_accounts_account_key':
      return orderError(OrderErrorCode.PayoutAlreadyExists);
    case 'orders_status_transition_check':
    case 'reservations_status_transition_check':
    case 'listings_status_transition_check':
      return orderError(OrderErrorCode.InvalidState);
    default:
      return undefined;
  }
}
