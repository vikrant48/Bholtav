import type { Database } from '@bholtav/db';
import type { Redis } from 'ioredis';
import { HealthService } from './health.service.js';

function fakeDatabase(options: {
  hasReplica?: boolean;
  ping: (target: 'primary' | 'replica') => Promise<number>;
}): Database {
  return { hasReplica: options.hasReplica ?? false, ping: options.ping } as unknown as Database;
}

function fakeRedis(ping: () => Promise<string>): Redis {
  return { ping } as unknown as Redis;
}

const redisUp = fakeRedis(() => Promise.resolve('PONG'));

describe('HealthService', () => {
  it('is ok when the database and Redis answer', async () => {
    const health = await new HealthService(
      fakeDatabase({ ping: () => Promise.resolve(3) }),
      redisUp,
    ).getHealth();

    expect(health.status).toBe('ok');
    expect(health.service).toBe('api');
    expect(health.checks.database).toEqual({ status: 'up', latencyMs: 3 });
    expect(health.checks.redis?.status).toBe('up');
    expect(health.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(Date.parse(health.timestamp))).toBe(false);
  });

  it('is degraded, without the reason, when the database is unreachable', async () => {
    const service = new HealthService(
      fakeDatabase({
        ping: () => Promise.reject(new Error('password authentication failed for user "bholtav"')),
      }),
      redisUp,
    );
    const health = await service.getHealth();

    expect(health.status).toBe('degraded');
    expect(health.checks.database).toEqual({ status: 'down' });
    expect(JSON.stringify(health)).not.toContain('bholtav');
  });

  it('is degraded when Redis is unreachable', async () => {
    const service = new HealthService(
      fakeDatabase({ ping: () => Promise.resolve(1) }),
      fakeRedis(() => Promise.reject(new Error('connect ECONNREFUSED'))),
    );
    const health = await service.getHealth();

    expect(health.status).toBe('degraded');
    expect(health.checks.redis).toEqual({ status: 'down' });
  });

  it('checks the read replica separately when one is configured', async () => {
    const service = new HealthService(
      fakeDatabase({
        hasReplica: true,
        ping: (target) =>
          target === 'replica' ? Promise.reject(new Error('timeout')) : Promise.resolve(2),
      }),
      redisUp,
    );
    const health = await service.getHealth();

    expect(health.status).toBe('degraded');
    expect(health.checks.database).toEqual({ status: 'up', latencyMs: 2 });
    expect(health.checks.databaseReplica).toEqual({ status: 'down' });
  });
});
