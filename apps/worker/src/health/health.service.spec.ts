import type { Database } from '@bholtav/db';
import type { Redis } from 'ioredis';
import { HealthService } from './health.service.js';

function fakeRedis(ping: () => Promise<string>): Redis {
  return { ping } as unknown as Redis;
}

function fakeDatabase(ping: () => Promise<number>): Database {
  return { ping } as unknown as Database;
}

const up = {
  redis: fakeRedis(() => Promise.resolve('PONG')),
  database: fakeDatabase(() => Promise.resolve(4)),
};
const down = {
  redis: fakeRedis(() => Promise.reject(new Error('connect ECONNREFUSED'))),
  database: fakeDatabase(() => Promise.reject(new Error('connect ECONNREFUSED'))),
};

describe('HealthService', () => {
  it('is ok when Redis and PostgreSQL answer', async () => {
    const health = await new HealthService(up.redis, up.database).getHealth();

    expect(health.status).toBe('ok');
    expect(health.service).toBe('worker');
    expect(health.checks.redis?.status).toBe('up');
    expect(health.checks.database).toEqual({ status: 'up', latencyMs: 4 });
  });

  it('is degraded when Redis is unreachable', async () => {
    const health = await new HealthService(down.redis, up.database).getHealth();

    expect(health.status).toBe('degraded');
    expect(health.checks.redis).toEqual({ status: 'down' });
    expect(health.checks.database?.status).toBe('up');
  });

  it('is degraded when PostgreSQL is unreachable', async () => {
    const health = await new HealthService(up.redis, down.database).getHealth();

    expect(health.status).toBe('degraded');
    expect(health.checks.database).toEqual({ status: 'down' });
  });
});
