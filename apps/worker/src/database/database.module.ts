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

/** Injection token for the process-wide `Database` (primary + optional read replica pools). */
export const DATABASE = Symbol('DATABASE');

/** Closes the connection pools once the job workers have stopped. */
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
          ...databaseOptionsFromEnv(env, 'bholtav-worker'),
          // An idle pooled connection dropped by the server: the pool replaces it on next use.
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
