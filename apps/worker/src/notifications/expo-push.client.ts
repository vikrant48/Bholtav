import type { PushChannel, PushData } from '@bholtav/validation';
import { z } from 'zod';

/*
 * Expo push service client (Step 16): https://docs.expo.dev/push-notifications/sending-notifications/
 * Expo forwards each message to FCM (Android) or APNs (iOS). A small fetch client instead of
 * expo-server-sdk: two endpoints, and retries are BullMQ's job.
 */

/** One message to one device. */
export interface ExpoPushMessage {
  readonly to: string;
  readonly title: string;
  readonly body: string;
  readonly data: PushData;
  readonly sound: 'default';
  readonly priority: 'high' | 'normal';
  /** Android notification channel (created by the mobile app). */
  readonly channelId: PushChannel;
  /** iOS app icon badge: unread notification center rows. */
  readonly badge?: number;
}

const errorDetailsSchema = z.object({ error: z.string().optional() }).loose().optional();

const ticketSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), id: z.string().min(1) }),
  z.object({ status: z.literal('error'), message: z.string(), details: errorDetailsSchema }),
]);
/** The answer for one message: a ticket ID (receipt later) or an error at once. */
export type ExpoPushTicket = z.output<typeof ticketSchema>;

const receiptSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok') }),
  z.object({ status: z.literal('error'), message: z.string(), details: errorDetailsSchema }),
]);
/** Whether FCM / APNs accepted a message. */
export type ExpoPushReceipt = z.output<typeof receiptSchema>;

const sendResponseSchema = z.object({ data: z.array(ticketSchema) });
const receiptsResponseSchema = z.object({ data: z.record(z.string(), receiptSchema) });

/** The token is no longer valid (app uninstalled, notifications reset): remove it. */
export const DEVICE_NOT_REGISTERED = 'DeviceNotRegistered';

/** Sends pushes. Production: `ExpoPushClient`; tests inject their own through `PUSH_TRANSPORT`. */
export interface PushTransport {
  /** Tickets in the order of `messages`. */
  send(messages: readonly ExpoPushMessage[]): Promise<ExpoPushTicket[]>;
  /** Receipts by ticket ID (tickets without a receipt yet are missing). */
  getReceipts(ticketIds: readonly string[]): Promise<Map<string, ExpoPushReceipt>>;
}

/** Injection token of the push transport. */
export const PUSH_TRANSPORT = Symbol('PUSH_TRANSPORT');

/** A failed request to the push service. `retryable`: network, timeout, 429 or 5xx. */
export class PushTransportError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'PushTransportError';
  }
}

/** Messages per send request and ticket IDs per receipts request (Expo limits). */
const SEND_CHUNK = 100;
const RECEIPTS_CHUNK = 300;
const REQUEST_TIMEOUT_MS = 15_000;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

export interface ExpoPushClientOptions {
  /** EXPO_ACCESS_TOKEN (optional). */
  readonly accessToken?: string | undefined;
  readonly baseUrl?: string;
  readonly fetch?: typeof fetch;
}

export class ExpoPushClient implements PushTransport {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly options: ExpoPushClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? 'https://exp.host/--/api/v2/push';
    this.fetchFn = options.fetch ?? fetch;
  }

  async send(messages: readonly ExpoPushMessage[]): Promise<ExpoPushTicket[]> {
    const tickets: ExpoPushTicket[] = [];
    for (const chunk of chunks(messages, SEND_CHUNK)) {
      const response = sendResponseSchema.safeParse(await this.post('/send', chunk));
      if (!response.success || response.data.data.length !== chunk.length) {
        throw new PushTransportError('Unexpected answer from the Expo push service', true);
      }
      tickets.push(...response.data.data);
    }
    return tickets;
  }

  async getReceipts(ticketIds: readonly string[]): Promise<Map<string, ExpoPushReceipt>> {
    const receipts = new Map<string, ExpoPushReceipt>();
    for (const chunk of chunks(ticketIds, RECEIPTS_CHUNK)) {
      const response = receiptsResponseSchema.safeParse(
        await this.post('/getReceipts', { ids: chunk }),
      );
      if (!response.success) {
        throw new PushTransportError('Unexpected answer from the Expo push service', true);
      }
      for (const [id, receipt] of Object.entries(response.data.data)) receipts.set(id, receipt);
    }
    return receipts;
  }

  private async post(path: string, body: unknown): Promise<unknown> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'accept-encoding': 'gzip, deflate',
      'content-type': 'application/json',
    };
    if (this.options.accessToken !== undefined) {
      headers['authorization'] = `Bearer ${this.options.accessToken}`;
    }
    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new PushTransportError(`Expo push request failed: ${(error as Error).message}`, true);
    }
    if (!response.ok) {
      // Never log the body: it may echo tokens.
      const retryable = response.status === 429 || response.status >= 500;
      throw new PushTransportError(
        `Expo push service answered ${String(response.status)}`,
        retryable,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new PushTransportError('Expo push service sent invalid JSON', true);
    }
  }
}

/** The first characters of a token, for logs (never the whole token). */
export function tokenHint(token: string): string {
  return `${token.slice(0, 22)}…`;
}
