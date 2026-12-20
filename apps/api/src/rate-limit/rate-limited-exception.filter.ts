import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { RateLimitedException } from './rate-limited.exception.js';

@Catch(RateLimitedException)
export class RateLimitedExceptionFilter implements ExceptionFilter<RateLimitedException> {
  catch(exception: RateLimitedException, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    void reply
      .status(exception.getStatus())
      .header('Retry-After', String(exception.retryAfterSeconds))
      .send(exception.getResponse());
  }
}
