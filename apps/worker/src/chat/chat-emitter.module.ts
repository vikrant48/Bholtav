import { Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { ChatEmitter } from './chat-emitter.js';

/**
 * The one Redis emitter of this process (live events to the realtime service's user rooms). Its own
 * module so chat, offers and notifications can share it without importing each other.
 */
@Module({
  providers: [
    { provide: ChatEmitter, inject: [ENV], useFactory: (env: Env) => new ChatEmitter(env) },
  ],
  exports: [ChatEmitter],
})
export class ChatEmitterModule {}
