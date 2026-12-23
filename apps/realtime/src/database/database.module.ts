import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { createDatabase, type Database, databaseOptionsFromEnv } from '@bholtav/db';
import { ENV, type Env } from '../config/env.js';

/**
 * Injection token for the process-wide `Database`. The realtime service only reads (who the
 * members of a conversation are): from the replica, falling back to the primary on a miss.
 */
export const DATABASE = Symbol('DATABASE');

/** Closes the connection pools when the service stops. */
@Injectable()
class DatabaseShutdown implements OnApplicationShutdown {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async onApplicationShutdown(): Promise<void> {
    await this.database.close();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: DATABASE,
      inject: [ENV],
      useFactory: (env: Env): Database => {
        const logger = new Logger('Database');
        return createDatabase({
          ...databaseOptionsFromEnv(env, 'bholtav-realtime'),
          onPoolError: (error, pool) => {
            logger.warn(`Idle ${pool} connection failed: ${error.message}`);
          },
        });
      },
    },
    DatabaseShutdown,
  ],
  exports: [DATABASE],
})
export class DatabaseModule {}
