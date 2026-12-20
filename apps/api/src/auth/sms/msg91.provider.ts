import { Logger } from '@nestjs/common';
import { maskPhone, type SmsProvider } from './sms-provider.js';

const FLOW_URL = 'https://control.msg91.com/api/v5/flow';
const TIMEOUT_MS = 10_000;

export interface Msg91Options {
  readonly authKey: string;
  readonly templateId: string;
  /** Variable of the DLT-approved template that receives the code. */
  readonly otpVariable: string;
  /** For tests. */
  readonly fetch?: typeof fetch;
}

/** MSG91 Flow API (template SMS). */
export class Msg91SmsProvider implements SmsProvider {
  private readonly logger = new Logger('Msg91');
  private readonly fetch: typeof fetch;

  constructor(private readonly options: Msg91Options) {
    this.fetch = options.fetch ?? fetch;
  }

  async sendOtp(phone: string, code: string): Promise<void> {
    const response = await this.fetch(FLOW_URL, {
      method: 'POST',
      headers: {
        authkey: this.options.authKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        template_id: this.options.templateId,
        short_url: '0',
        // MSG91 expects the number with country code and without '+'.
        recipients: [{ mobiles: phone.replace(/^\+/, ''), [this.options.otpVariable]: code }],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // Non-JSON answer: judged by the status code below.
    }
    const type =
      typeof body === 'object' && body !== null ? (body as { type?: unknown }).type : undefined;
    if (!response.ok || type === 'error') {
      // Never log the code; the number only masked.
      this.logger.error(
        `MSG91 rejected the OTP SMS to ${maskPhone(phone)} (HTTP ${String(response.status)})`,
      );
      throw new Error(`MSG91 returned HTTP ${String(response.status)}`);
    }
  }
}
