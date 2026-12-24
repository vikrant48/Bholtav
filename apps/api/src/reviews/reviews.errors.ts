import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  type HttpException,
  NotFoundException,
} from '@nestjs/common';
import { ReviewErrorCode } from '@bholtav/validation';
import { postgresErrorOf } from '../offers/offers.errors.js';

/**
 * The HTTP error of a review code (the body's `message` is the code; clients translate it):
 * 404 no such order (or not yours) / user, 403 not allowed, 400 contact details in the comment,
 * 409 for everything that depends on the order's state or time.
 */
export function reviewError(code: ReviewErrorCode): HttpException {
  switch (code) {
    case ReviewErrorCode.NotFound:
      return new NotFoundException(code);
    case ReviewErrorCode.NotAllowed:
      return new ForbiddenException(code);
    case ReviewErrorCode.ContactDetailsBlocked:
      return new BadRequestException(code);
    case ReviewErrorCode.OrderNotCompleted:
    case ReviewErrorCode.AlreadyReviewed:
    case ReviewErrorCode.WindowClosed:
      return new ConflictException(code);
  }
}

/**
 * The review error a database constraint or trigger stands for, when a concurrent change got
 * there first despite the checks under the order lock: undefined for anything else (a bug: 500).
 */
export function reviewErrorFromDatabase(error: unknown): HttpException | undefined {
  const postgres = postgresErrorOf(error);
  if (postgres === undefined) return undefined;
  switch (postgres.constraint) {
    case 'reviews_order_reviewer_key':
      return reviewError(ReviewErrorCode.AlreadyReviewed);
    case 'reviews_order_check':
      return reviewError(ReviewErrorCode.OrderNotCompleted);
    default:
      return undefined;
  }
}
