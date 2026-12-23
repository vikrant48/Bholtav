import type { Redis } from 'ioredis';
import type { Env } from '../config/env.js';
import { PresenceService } from './presence.service.js';

const env = { PRESENCE_HEARTBEAT_SECONDS: 30, PRESENCE_STALE_SECONDS: 75 } as Env;

function fakeRedis() {
  const commands: unknown[][] = [];
  const pipeline = {
    zadd: (...args: unknown[]) => commands.push(['zadd', ...args]),
    zrem: (...args: unknown[]) => commands.push(['zrem', ...args]),
    zremrangebyscore: (...args: unknown[]) => commands.push(['zremrangebyscore', ...args]),
    expire: (...args: unknown[]) => commands.push(['expire', ...args]),
    exec: vi.fn(() => Promise.resolve([])),
  };
  const redis = {
    pipeline: () => pipeline,
    zrem: vi.fn((...args: unknown[]) => {
      commands.push(['zrem', ...args]);
      return Promise.resolve(1);
    }),
  };
  return { redis, pipeline, commands };
}

describe('PresenceService', () => {
  it('scores sockets by heartbeat, drops stale ones and sets a TTL', async () => {
    const { redis, commands } = fakeRedis();
    const presence = new PresenceService(redis as unknown as Redis, env);

    await presence.connected('user-1', 'socket-a');
    commands.length = 0;
    await presence.heartbeat(1_000_000);

    expect(commands).toEqual([
      ['zadd', 'presence:user-1', 1_000_000, 'socket-a'],
      ['zremrangebyscore', 'presence:user-1', '-inf', `(${String(1_000_000 - 75_000)}`],
      ['expire', 'presence:user-1', 105],
    ]);
  });

  it('removes a socket on disconnect and stops refreshing it', async () => {
    const { redis, commands } = fakeRedis();
    const presence = new PresenceService(redis as unknown as Redis, env);
    await presence.connected('user-1', 'socket-a');

    await presence.disconnected('socket-a');
    expect(redis.zrem).toHaveBeenCalledWith('presence:user-1', 'socket-a');

    commands.length = 0;
    await presence.heartbeat();
    expect(commands).toEqual([]);
  });

  it('never throws when Redis fails', async () => {
    const { redis, pipeline } = fakeRedis();
    pipeline.exec.mockRejectedValueOnce(new Error('down'));
    const presence = new PresenceService(redis as unknown as Redis, env);
    await expect(presence.connected('user-1', 'socket-a')).resolves.toBeUndefined();
  });
});
