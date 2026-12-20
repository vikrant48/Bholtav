import type { Database } from '@bholtav/db';
import { HealthService } from './health.service.js';

function fakeDatabase(options: {
  hasReplica?: boolean;
  ping: (target: 'primary' | 'replica') => Promise<number>;
}): Database {
  return { hasReplica: options.hasReplica ?? false, ping: options.ping } as unknown as Database;
}

describe('HealthService', () => {
  it('is ok when the database answers', async () => {
    const health = await new HealthService(
      fakeDatabase({ ping: () => Promise.resolve(3) }),
    ).getHealth();

    expect(health.status).toBe('ok');
    expect(health.service).toBe('api');
    expect(health.checks).toEqual({ database: { status: 'up', latencyMs: 3 } });
    expect(health.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(Date.parse(health.timestamp))).toBe(false);
  });

  it('is degraded, without the reason, when the database is unreachable', async () => {
    const service = new HealthService(
      fakeDatabase({
        ping: () => Promise.reject(new Error('password authentication failed for user "bholtav"')),
      }),
    );
    const health = await service.getHealth();

    expect(health.status).toBe('degraded');
    expect(health.checks).toEqual({ database: { status: 'down' } });
    expect(JSON.stringify(health)).not.toContain('bholtav');
  });

  it('checks the read replica separately when one is configured', async () => {
    const service = new HealthService(
      fakeDatabase({
        hasReplica: true,
        ping: (target) =>
          target === 'replica' ? Promise.reject(new Error('timeout')) : Promise.resolve(2),
      }),
    );
    const health = await service.getHealth();

    expect(health.status).toBe('degraded');
    expect(health.checks).toEqual({
      database: { status: 'up', latencyMs: 2 },
      databaseReplica: { status: 'down' },
    });
  });
});
