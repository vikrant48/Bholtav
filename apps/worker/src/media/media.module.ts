import { Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { ModerationCoreModule } from '../moderation/moderation-core.module.js';
import { MediaCleanupService } from './media-cleanup.service.js';
import { MediaImageService } from './media-image.service.js';
import { MediaStorageService } from './media-storage.service.js';
import { MediaVideoService } from './media-video.service.js';
import { MediaProcessor } from './media.processor.js';
import { MediaRepository } from './media.repository.js';
import { MUX_API, MuxHttpApi } from './mux-api.js';

/**
 * Image processing, Mux clips of trimmed videos and media file cleanup (Steps 7 and 9); the checks
 * of listing photos (Step 19: perceptual hash, NSFW).
 */
@Module({
  imports: [ModerationCoreModule],
  providers: [
    MediaRepository,
    MediaStorageService,
    MediaImageService,
    MediaVideoService,
    MediaCleanupService,
    MediaProcessor,
    {
      provide: MUX_API,
      inject: [ENV],
      useFactory: (env: Env): MuxHttpApi | null =>
        env.MUX_TOKEN_ID !== undefined && env.MUX_TOKEN_SECRET !== undefined
          ? new MuxHttpApi(env.MUX_TOKEN_ID, env.MUX_TOKEN_SECRET)
          : null,
    },
  ],
})
export class MediaModule {}
