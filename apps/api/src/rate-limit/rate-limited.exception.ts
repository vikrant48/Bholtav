import { HttpException, HttpStatus } from '@nestjs/common';
import { type ApiErrorResponse, AuthErrorCode } from '@bholtav/validation';

/** 429 with the wait in the body; RateLimitedExceptionFilter also sets `Retry-After`. */
export class RateLimitedException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    const body: ApiErrorResponse = {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      error: 'Too Many Requests',
      message: AuthErrorCode.RateLimited,
      retryAfterSeconds,
    };
    super(body, HttpStatus.TOO_MANY_REQUESTS);
  }
}
