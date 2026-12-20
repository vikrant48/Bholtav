import { Logger } from '@nestjs/common';
import { maskPhone, type SmsProvider } from './sms-provider.js';

/**
 * Local development and tests: prints the code to the API log instead of sending an SMS, so no
 * real phone receives messages (the seed numbers may belong to real people). The environment
 * schema refuses SMS_PROVIDER=console in production.
 */
export class ConsoleSmsProvider implements SmsProvider {
  private readonly logger = new Logger('ConsoleSms');

  constructor(nodeEnv: string) {
    if (nodeEnv === 'production') {
      throw new Error('ConsoleSmsProvider must not be used in production');
    }
  }

  sendOtp(phone: string, code: string): Promise<void> {
    this.logger.warn(`OTP for ${maskPhone(phone)}: ${code} (not sent: SMS_PROVIDER=console)`);
    return Promise.resolve();
  }
}
