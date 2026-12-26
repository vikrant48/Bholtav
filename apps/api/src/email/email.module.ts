import { Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { ConsoleEmailProvider } from './console.provider.js';
import { EMAIL_PROVIDER, type EmailProvider } from './email-provider.js';
import { ResendEmailProvider } from './resend.provider.js';

/** The app's name as the sender, shown in the inbox. */
const SENDER_NAME = 'Bhavbol';

@Module({
  providers: [
    {
      provide: EMAIL_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env): EmailProvider => {
        if (env.EMAIL_PROVIDER === 'resend') {
          if (env.RESEND_API_KEY === undefined || env.EMAIL_FROM_ADDRESS === undefined) {
            throw new Error('Resend is not configured');
          }
          return new ResendEmailProvider({
            apiKey: env.RESEND_API_KEY,
            from: `${SENDER_NAME} <${env.EMAIL_FROM_ADDRESS}>`,
          });
        }
        if (env.EMAIL_PROVIDER === 'none') {
          // Never reached for password resets: they are refused first when email is switched off.
          return {
            send: () => Promise.reject(new Error('Email is switched off (EMAIL_PROVIDER=none)')),
          };
        }
        return new ConsoleEmailProvider(env.NODE_ENV);
      },
    },
  ],
  exports: [EMAIL_PROVIDER],
})
export class EmailModule {}
