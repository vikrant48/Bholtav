import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

export interface PongPayload {
  serverTime: string;
}

/**
 * Root Socket.IO gateway. For now it only answers `ping`, which clients use to check that the
 * realtime connection works. Authentication, chat and offer events are added in later steps.
 */
@WebSocketGateway()
export class EventsGateway {
  @SubscribeMessage('ping')
  handlePing(): PongPayload {
    return { serverTime: new Date().toISOString() };
  }
}
