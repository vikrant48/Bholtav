import { Logger } from '@nestjs/common';
import { type EmailMessage, type EmailProvider, maskEmail } from './email-provider.js';

/**
 * Local development and tests: prints the email (with its links) to the API log instead of
 * sending it, so no real mailbox receives anything. The environment schema refuses
 * EMAIL_PROVIDER=console in production.
 */
export class ConsoleEmailProvider implements EmailProvider {
  private readonly logger = new Logger('ConsoleEmail');

  constructor(nodeEnv: string) {
    if (nodeEnv === 'production') {
      throw new Error('ConsoleEmailProvider must not be used in production');
    }
  }

  send(message: EmailMessage): Promise<void> {
    this.logger.warn(
      `Email to ${maskEmail(message.to)} (not sent: EMAIL_PROVIDER=console)\n` +
        `Subject: ${message.subject}\n${message.text}`,
    );
    return Promise.resolve();
  }
}
