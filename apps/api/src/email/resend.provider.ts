import { Logger } from '@nestjs/common';
import { type EmailMessage, type EmailProvider, maskEmail } from './email-provider.js';

const SEND_URL = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;

export interface ResendOptions {
  readonly apiKey: string;
  /** `Name <address>`; the address's domain must be verified in Resend. */
  readonly from: string;
  /** For tests. */
  readonly fetch?: typeof fetch;
}

/** Resend (https://resend.com/docs/api-reference/emails/send-email). */
export class ResendEmailProvider implements EmailProvider {
  private readonly logger = new Logger('Resend');
  private readonly fetch: typeof fetch;

  constructor(private readonly options: ResendOptions) {
    this.fetch = options.fetch ?? fetch;
  }

  async send(message: EmailMessage): Promise<void> {
    const response = await this.fetch(SEND_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.options.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        from: this.options.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      // Never log the content (it may hold a reset link); the address only masked.
      this.logger.error(
        `Resend refused an email to ${maskEmail(message.to)} (HTTP ${String(response.status)})`,
      );
      throw new Error(`Resend returned HTTP ${String(response.status)}`);
    }
  }
}
