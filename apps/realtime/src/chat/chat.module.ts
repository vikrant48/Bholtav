import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ChatTypingService } from './chat-typing.service.js';
import { ConversationMembersRepository } from './conversation-members.repository.js';
import { ConversationMembersService } from './conversation-members.service.js';
import { TypingRateLimiter } from './typing-rate-limiter.js';

/**
 * Chat in the realtime service (Step 14): typing indicators. Messages and read receipts are saved
 * by the API, which broadcasts them through the Redis emitter straight to the user rooms.
 */
@Module({
  imports: [AuthModule],
  providers: [
    ConversationMembersRepository,
    ConversationMembersService,
    TypingRateLimiter,
    ChatTypingService,
  ],
  exports: [ChatTypingService],
})
export class ChatModule {}
