import type { SmsProvider } from '../../src/auth/sms/sms-provider.js';

/** Test SMS sender: keeps the codes instead of sending them. */
export class RecordingSmsProvider implements SmsProvider {
  readonly sent: { phone: string; code: string }[] = [];
  failNext = false;

  sendOtp(phone: string, code: string): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('provider down'));
    }
    this.sent.push({ phone, code });
    return Promise.resolve();
  }

  lastCode(phone: string): string {
    const message = this.sent.findLast((entry) => entry.phone === phone);
    if (message === undefined) throw new Error(`No SMS sent to ${phone}`);
    return message.code;
  }
}
