import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';

/**
 * Socket.IO adapter backed by Redis pub/sub, so events reach clients connected to any
 * realtime instance (required to scale horizontally behind a load balancer). The API and the
 * worker publish to the same channels with the Redis emitter (`key`: `socketIoRedisKey(...)`).
 */
export class RedisIoAdapter extends IoAdapter {
  private pubClient: Redis | undefined;
  private subClient: Redis | undefined;
  private adapterConstructor: ReturnType<typeof createAdapter> | undefined;

  constructor(
    app: INestApplicationContext,
    private readonly redisUrl: string,
    private readonly corsOrigins: string[],
    /** Channel key shared with the emitters (`<REDIS_KEY_PREFIX>socket.io`). */
    private readonly channelKey: string,
  ) {
    super(app);
  }

  async connectToRedis(): Promise<void> {
    this.pubClient = new Redis(this.redisUrl, { lazyConnect: true });
    this.subClient = this.pubClient.duplicate();
    await Promise.all([this.pubClient.connect(), this.subClient.connect()]);
    this.adapterConstructor = createAdapter(this.pubClient, this.subClient, {
      key: this.channelKey,
    });
  }

  override createIOServer(port: number | undefined, options?: ServerOptions): Server {
    if (!this.adapterConstructor) {
      throw new Error('RedisIoAdapter.connectToRedis() must be called before the server starts');
    }
    // Socket.IO fills in defaults for any option not given, but Nest types the parameter as the
    // complete ServerOptions, hence the assertion on the partial object.
    const serverOptions = {
      ...options,
      cors: { origin: this.corsOrigins, credentials: true },
    } as ServerOptions;
    const server = super.createIOServer(port, serverOptions);
    server.adapter(this.adapterConstructor);
    return server;
  }

  override async close(server: Server): Promise<void> {
    await super.close(server);
    await Promise.all([this.pubClient?.quit(), this.subClient?.quit()]);
  }
}
