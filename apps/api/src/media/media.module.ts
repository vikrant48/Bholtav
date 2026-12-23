import { Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { MediaController } from './media.controller.js';
import { MediaRepository } from './media.repository.js';
import { MediaService } from './media.service.js';
import { MUX_CLIENT, MuxHttpClient } from './mux.client.js';
import { MuxWebhookController } from './mux-webhook.controller.js';
import { MuxWebhookService } from './mux-webhook.service.js';
import { StorageService } from './storage.service.js';

@Module({
  controllers: [MediaController, MuxWebhookController],
  providers: [
    MediaRepository,
    MediaService,
    MuxWebhookService,
    StorageService,
    {
      provide: MUX_CLIENT,
      inject: [ENV],
      useFactory: (env: Env): MuxHttpClient | null =>
        env.MUX_TOKEN_ID !== undefined && env.MUX_TOKEN_SECRET !== undefined
          ? new MuxHttpClient(env.MUX_TOKEN_ID, env.MUX_TOKEN_SECRET)
          : null,
    },
  ],
  exports: [MediaRepository, StorageService],
})
export class MediaModule {}
