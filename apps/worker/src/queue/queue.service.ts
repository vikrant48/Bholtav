import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleDestroy,
} from '@nestjs/common';
import { type DefaultJobOptions, type Processor, Queue, Worker, type WorkerOptions } from 'bullmq';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';

/** Options a feature may set on its worker; connection and key prefix are always ours. */
export type JobWorkerOptions = Omit<WorkerOptions, 'connection' | 'prefix'>;

/**
 * Owns every BullMQ queue and worker of this process and their Redis connections.
 *
 * - Queues (producers) share one connection that fails a command after a few retries, so a
 *   Redis outage surfaces as an error (the outbox relay then retries later) instead of hanging.
 * - Each worker gets its own connection with `maxRetriesPerRequest: null`, as BullMQ requires
 *   for its blocking commands.
 *
 * Shutdown order: workers stop first (`onModuleDestroy`, letting running jobs finish), then queues
 * and connections close (`onApplicationShutdown`), and the database pools last.
 */
@Injectable()
export class QueueService implements OnModuleDestroy, OnApplicationShutdown {
  private readonly logger = new Logger('Queues');
  private readonly queues = new Map<string, Queue>();
  private readonly workers: { worker: Worker; connection: Redis }[] = [];
  private readonly jobDefaults = new Map<string, DefaultJobOptions>();
  private producerConnection: Redis | undefined;

  constructor(@Inject(ENV) private readonly env: Env) {}

  /**
   * Job options for every job added to a queue, e.g. retries for the jobs the outbox relay adds.
   * Call it before the queue is first used (in `onModuleInit`: the relay starts at bootstrap).
   */
  setJobDefaults(name: string, options: DefaultJobOptions): void {
    if (this.queues.has(name)) throw new Error(`Queue ${name} is already in use`);
    this.jobDefaults.set(name, options);
  }

  /** The queue with this name (created on first use). */
  queue(name: string): Queue {
    let queue = this.queues.get(name);
    if (queue === undefined) {
      queue = new Queue(name, {
        connection: this.producer(),
        prefix: this.env.QUEUE_PREFIX,
        defaultJobOptions: {
          // Keep finished jobs long enough to dedupe re-published events (same job id) and to
          // inspect recent failures; Redis memory stays bounded either way.
          removeOnComplete: { age: 24 * 3600, count: 10_000 },
          removeOnFail: { age: 7 * 24 * 3600, count: 10_000 },
          ...this.jobDefaults.get(name),
        },
      });
      queue.on('error', (error) => {
        this.logger.error(`Queue ${name}: ${error.message}`);
      });
      this.queues.set(name, queue);
    }
    return queue;
  }

  /** Starts a worker that processes the jobs of one queue. */
  createWorker(name: string, processor: Processor, options: JobWorkerOptions = {}): Worker {
    const connection = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: null });
    connection.on('error', (error: Error) => {
      this.logger.error(`Worker ${name} Redis connection: ${error.message}`);
    });
    const worker = new Worker(name, processor, {
      ...options,
      connection,
      prefix: this.env.QUEUE_PREFIX,
    });
    worker.on('error', (error) => {
      this.logger.error(`Worker ${name}: ${error.message}`);
    });
    worker.on('failed', (job, error) => {
      this.logger.error(
        `Job ${name}/${job?.name ?? '?'} (${job?.id ?? '?'}) failed: ${error.message}`,
      );
    });
    this.workers.push({ worker, connection });
    return worker;
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.workers.map(({ worker }) => worker.close()));
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
    const connections = [this.producerConnection, ...this.workers.map((entry) => entry.connection)];
    await Promise.all(
      connections.map(async (connection) => {
        if (connection !== undefined && connection.status !== 'end') await connection.quit();
      }),
    );
  }

  private producer(): Redis {
    if (this.producerConnection === undefined) {
      this.producerConnection = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: 3 });
      this.producerConnection.on('error', (error: Error) => {
        this.logger.error(`Queue Redis connection: ${error.message}`);
      });
    }
    return this.producerConnection;
  }
}
