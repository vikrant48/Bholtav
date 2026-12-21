import type { Database } from '@bholtav/db';
import type { SearchClient } from '@bholtav/search';
import type { Redis } from 'ioredis';
import { HealthService } from './health.service.js';

function fakeRedis(ping: () => Promise<string>): Redis {
  return { ping } as unknown as Redis;
}

function fakeDatabase(ping: () => Promise<number>): Database {
  return { ping } as unknown as Database;
}

function fakeSearch(status: () => Promise<string>): SearchClient {
  return {
    cluster: { health: async () => ({ body: { status: await status() } }) },
  } as unknown as SearchClient;
}

const up = {
  redis: fakeRedis(() => Promise.resolve('PONG')),
  database: fakeDatabase(() => Promise.resolve(4)),
  search: fakeSearch(() => Promise.resolve('green')),
};
const down = {
  redis: fakeRedis(() => Promise.reject(new Error('connect ECONNREFUSED'))),
  database: fakeDatabase(() => Promise.reject(new Error('connect ECONNREFUSED'))),
  search: fakeSearch(() => Promise.reject(new Error('connect ECONNREFUSED'))),
};

describe('HealthService', () => {
  it('is ok when Redis, PostgreSQL and OpenSearch answer', async () => {
    const health = await new HealthService(up.redis, up.database, up.search).getHealth();

    expect(health.status).toBe('ok');
    expect(health.service).toBe('worker');
    expect(health.checks.redis?.status).toBe('up');
    expect(health.checks.database).toEqual({ status: 'up', latencyMs: 4 });
  });

  it('is degraded when Redis is unreachable', async () => {
    const health = await new HealthService(down.redis, up.database, up.search).getHealth();

    expect(health.status).toBe('degraded');
    expect(health.checks.redis).toEqual({ status: 'down' });
    expect(health.checks.database?.status).toBe('up');
  });

  it('is degraded when PostgreSQL is unreachable', async () => {
    const health = await new HealthService(up.redis, down.database, up.search).getHealth();

    expect(health.status).toBe('degraded');
    expect(health.checks.database).toEqual({ status: 'down' });
  });

  it('reports OpenSearch unreachable or red without making the worker degraded', async () => {
    const unreachable = await new HealthService(up.redis, up.database, down.search).getHealth();
    expect(unreachable.status).toBe('ok');
    expect(unreachable.checks.opensearch).toEqual({ status: 'down' });

    const red = fakeSearch(() => Promise.resolve('red'));
    const redHealth = await new HealthService(up.redis, up.database, red).getHealth();
    expect(redHealth.checks.opensearch).toEqual({ status: 'down' });
  });

  it('accepts a yellow single-node cluster', async () => {
    const yellow = fakeSearch(() => Promise.resolve('yellow'));
    const health = await new HealthService(up.redis, up.database, yellow).getHealth();
    expect(health.checks.opensearch?.status).toBe('up');
  });
});
