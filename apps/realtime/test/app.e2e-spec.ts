// Integration test: needs the Redis from docker-compose.yml (or REDIS_URL pointing at one).
import type { AddressInfo } from 'node:net';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { HealthResponse } from '@bholtav/shared-types';
import { io, type Socket } from 'socket.io-client';
import { createApp } from '../src/app.factory.js';
import type { PongPayload } from '../src/events/events.gateway.js';
import { loadEnv } from '../src/config/env.js';

describe('Realtime service (e2e)', () => {
  let app: NestFastifyApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      PORT: '4001',
      REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    });
    app = await createApp(env);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${String(port)}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health reports Redis as up', async () => {
    const response = await fetch(`${baseUrl}/health`);

    expect(response.status).toBe(200);
    const body = (await response.json()) as HealthResponse;
    expect(body.status).toBe('ok');
    expect(body.checks.redis?.status).toBe('up');
  });

  it('answers a Socket.IO ping', async () => {
    const socket: Socket = io(baseUrl, { transports: ['websocket'], forceNew: true });
    try {
      const pong = (await socket.timeout(5000).emitWithAck('ping')) as PongPayload;
      expect(Number.isNaN(Date.parse(pong.serverTime))).toBe(false);
    } finally {
      socket.disconnect();
    }
  });
});
