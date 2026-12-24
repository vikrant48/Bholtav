import { AdminAuthErrorCode, AdminErrorCode } from '@bholtav/validation';
import { ApiError, NETWORK_ERROR_CODE } from './api';
import { formatDateTime } from './format';

/** English texts for the error codes the admin panel meets (internal tool: English only). */
const MESSAGES: Readonly<Record<string, string>> = {
  [AdminAuthErrorCode.InvalidCredentials]: 'Wrong email or password.',
  [AdminAuthErrorCode.ChallengeInvalid]: 'This sign-in has expired. Enter your password again.',
  [AdminAuthErrorCode.CodeInvalid]: 'That code is not valid. Try the newest code from your app.',
  [AdminAuthErrorCode.SessionRequired]: 'Sign in to the admin panel again.',
  [AdminAuthErrorCode.TooManyAttempts]: 'Too many attempts. Wait a moment and try again.',
  [AdminErrorCode.CategoryLockedChange]:
    'Slugs, field keys, field types and option values cannot be changed or removed.',
  [AdminErrorCode.CategorySlugTaken]: 'Another category already uses this slug.',
  [AdminErrorCode.CategoryParentInvalid]: 'Pick a top-level category as the parent.',
  [AdminErrorCode.UserHasOpenOrders]:
    'This user has open orders. Resolve them before banning the account.',
  [AdminErrorCode.CannotChangeOwnRole]: 'You cannot change your own role or 2FA.',
  [AdminErrorCode.LastAdmin]: 'The last admin cannot be demoted.',
  [AdminErrorCode.StaffProtected]: 'Staff accounts must be demoted before they can be restricted.',
  [AdminErrorCode.InvalidUserState]: 'The account is not in a state that allows this action.',
  [AdminErrorCode.BannedTermExists]: 'This term is already in the list.',
  [AdminErrorCode.BannedTermNotFound]: 'This term no longer exists.',
  [AdminErrorCode.CategoryNotFound]: 'This category no longer exists.',
  'auth.forbidden': 'Your role cannot do this.',
  'auth.unauthorized': 'Your session has ended. Sign in again.',
  'moderation.case_not_found': 'This case no longer exists.',
  'moderation.case_resolved': 'Someone already resolved this case.',
  [NETWORK_ERROR_CODE]: 'The server could not be reached. Check your connection and try again.',
};

/** A readable English message for any error thrown by `unwrap` (or anything else). */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const known = MESSAGES[error.code];
    if (known !== undefined) {
      const retryAt = error.details?.retryAt;
      return typeof retryAt === 'string'
        ? `${known} (try again after ${formatDateTime(retryAt)})`
        : known;
    }
    if (error.code.startsWith('validation.')) return `Some values are not valid (${error.code}).`;
    if (error.status === 404) return 'Not found. It may have been removed.';
    if (error.status === 409) return `This action is not possible right now (${error.code}).`;
    return `Something went wrong (${error.code}).`;
  }
  return 'Something went wrong. Try again.';
}
