import type { Redis } from 'ioredis';
import { HealthService } from './health.service.js';

function fakeRedis(ping: () => Promise<string>): Redis {
  return { ping } as unknown as Redis;
}

describe('HealthService', () => {
  it('is ok when Redis answers', async () => {
    const service = new HealthService(fakeRedis(() => Promise.resolve('PONG')));
    const health = await service.getHealth();

    expect(health.status).toBe('ok');
    expect(health.service).toBe('realtime');
    expect(health.checks.redis?.status).toBe('up');
  });

  it('is degraded when Redis is unreachable', async () => {
    const service = new HealthService(
      fakeRedis(() => Promise.reject(new Error('connect ECONNREFUSED'))),
    );
    const health = await service.getHealth();

    expect(health.status).toBe('degraded');
    expect(health.checks.redis).toEqual({ status: 'down' });
  });
});
