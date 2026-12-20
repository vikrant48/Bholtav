import { Module } from '@nestjs/common';
import { OutboxRelayProcessor } from './outbox-relay.processor.js';
import { OutboxRelayService } from './outbox-relay.service.js';
import { OutboxRepository } from './outbox.repository.js';
import { OUTBOX_ROUTES, OUTBOX_ROUTES_TOKEN } from './outbox.routes.js';

@Module({
  providers: [
    { provide: OUTBOX_ROUTES_TOKEN, useValue: OUTBOX_ROUTES },
    OutboxRepository,
    OutboxRelayService,
    OutboxRelayProcessor,
  ],
  exports: [OutboxRelayService],
})
export class OutboxModule {}
