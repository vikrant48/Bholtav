import {
  Controller,
  Headers,
  HttpCode,
  Post,
  type RawBodyRequest,
  Req,
  SerializeOptions,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Public } from '../auth/decorators.js';
import { MuxWebhookService } from './mux-webhook.service.js';

/** Mux calls this (not our apps), so it is left out of the public API document. */
@ApiExcludeController()
@Public()
@Controller('webhooks/mux')
export class MuxWebhookController {
  constructor(private readonly webhooks: MuxWebhookService) {}

  /**
   * Verified against the raw request bytes (the app is created with `rawBody: true`). Answers 204
   * once handled (or already handled); any error makes Mux retry.
   */
  @Post()
  @HttpCode(204)
  @SerializeOptions({ schema: z.undefined() })
  async receive(
    @Headers('mux-signature') signature: string | undefined,
    @Req() request: RawBodyRequest<FastifyRequest>,
  ): Promise<void> {
    await this.webhooks.handle(signature, request.rawBody);
  }
}
