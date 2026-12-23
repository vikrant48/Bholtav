import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ChatModule } from '../chat/chat.module.js';
import { PresenceService } from '../presence/presence.service.js';
import { EventsGateway } from './events.gateway.js';

@Module({
  imports: [AuthModule, ChatModule],
  providers: [EventsGateway, PresenceService],
})
export class EventsModule {}
