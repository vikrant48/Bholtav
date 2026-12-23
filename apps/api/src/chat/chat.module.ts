import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module.js';
import { OffersCoreModule } from '../offers/offers-core.module.js';
import { ChatBroadcaster } from './chat-broadcaster.js';
import { ChatController } from './chat.controller.js';
import { ChatRepository } from './chat.repository.js';
import { ChatService } from './chat.service.js';

/**
 * Chat (Step 14). Messages are saved here and broadcast through the realtime service's Redis
 * adapter (ChatBroadcaster); typing indicators never pass through the API. Offer cards get their
 * live state from OffersCoreModule (Step 15); the offers module uses the broadcaster and the
 * message views from here.
 */
@Module({
  imports: [MediaModule, OffersCoreModule],
  controllers: [ChatController],
  providers: [ChatRepository, ChatService, ChatBroadcaster],
  exports: [ChatService, ChatBroadcaster],
})
export class ChatModule {}
