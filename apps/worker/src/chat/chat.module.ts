import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ChatEmitterModule } from './chat-emitter.module.js';
import { ChatSystemMessagesRepository } from './chat-system-messages.repository.js';
import { ChatSystemMessagesService } from './chat-system-messages.service.js';
import { ChatProcessor } from './chat.processor.js';

/**
 * Chat jobs (Step 14): system notices in the chats of sold or removed listings, broadcast through
 * the realtime service's Redis channels, and the `chat.message_created` events (batched push to
 * the recipient, Step 16).
 */
@Module({
  imports: [ChatEmitterModule, NotificationsModule],
  providers: [ChatSystemMessagesRepository, ChatSystemMessagesService, ChatProcessor],
  // The offers jobs (Step 15) broadcast through the same emitter.
  exports: [ChatEmitterModule],
})
export class ChatModule {}
