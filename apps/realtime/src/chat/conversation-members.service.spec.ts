import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { loadEnv } from '../config/env.js';
import type {
  ConversationMembers,
  ConversationMembersRepository,
} from './conversation-members.repository.js';
import {
  conversationMembersCacheKey,
  ConversationMembersService,
} from './conversation-members.service.js';

const env = loadEnv({
  REDIS_URL: 'redis://localhost:6379',
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  JWT_ACCESS_SECRET: 'local_only_realtime_test_secret_0123456789abcdef',
  CHAT_MEMBERS_CACHE_SECONDS: '120',
});

const conversationId = randomUUID();
const MEMBERS: ConversationMembers = { buyerId: randomUUID(), sellerId: randomUUID() };

function fakeRedis(store = new Map<string, string>(), failing = false) {
  const set = vi.fn((key: string, value: string) => {
    if (failing) return Promise.reject(new Error('down'));
    store.set(key, value);
    return Promise.resolve('OK');
  });
  const get = vi.fn((key: string) =>
    failing ? Promise.reject(new Error('down')) : Promise.resolve(store.get(key) ?? null),
  );
  return { redis: { get, set } as unknown as Redis, set, get, store };
}

function repository(members: ConversationMembers | undefined) {
  const find = vi.fn(() => Promise.resolve(members));
  return { repo: { find } as unknown as ConversationMembersRepository, find };
}

describe('ConversationMembersService', () => {
  it('reads the database once, then the cache', async () => {
    const { redis, set } = fakeRedis();
    const { repo, find } = repository(MEMBERS);
    const service = new ConversationMembersService(repo, redis, env);

    await expect(service.find(conversationId)).resolves.toEqual(MEMBERS);
    await expect(service.find(conversationId)).resolves.toEqual(MEMBERS);
    expect(find).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith(
      conversationMembersCacheKey(conversationId),
      JSON.stringify(MEMBERS),
      'EX',
      120,
    );
  });

  it('does not cache unknown conversations', async () => {
    const { redis, set } = fakeRedis();
    const { repo, find } = repository(undefined);
    const service = new ConversationMembersService(repo, redis, env);
    await expect(service.find(conversationId)).resolves.toBeUndefined();
    await expect(service.find(conversationId)).resolves.toBeUndefined();
    expect(find).toHaveBeenCalledTimes(2);
    expect(set).not.toHaveBeenCalled();
  });

  it('ignores a broken cache entry and a failing Redis', async () => {
    const store = new Map([[conversationMembersCacheKey(conversationId), '{"buyerId":"x"}']]);
    const { repo } = repository(MEMBERS);
    await expect(
      new ConversationMembersService(repo, fakeRedis(store).redis, env).find(conversationId),
    ).resolves.toEqual(MEMBERS);
    await expect(
      new ConversationMembersService(repo, fakeRedis(new Map(), true).redis, env).find(
        conversationId,
      ),
    ).resolves.toEqual(MEMBERS);
  });

  it('names the other member', () => {
    expect(ConversationMembersService.otherMember(MEMBERS, MEMBERS.buyerId)).toBe(MEMBERS.sellerId);
    expect(ConversationMembersService.otherMember(MEMBERS, MEMBERS.sellerId)).toBe(MEMBERS.buyerId);
    expect(ConversationMembersService.otherMember(MEMBERS, randomUUID())).toBeUndefined();
  });
});
