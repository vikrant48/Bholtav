import { Module } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { ConsoleSmsProvider } from './console.provider.js';
import { Msg91SmsProvider } from './msg91.provider.js';
import { SMS_PROVIDER, type SmsProvider } from './sms-provider.js';

@Module({
  providers: [
    {
      provide: SMS_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env): SmsProvider => {
        if (env.SMS_PROVIDER === 'msg91') {
          if (env.MSG91_AUTH_KEY === undefined || env.MSG91_OTP_TEMPLATE_ID === undefined) {
            throw new Error('MSG91 is not configured');
          }
          return new Msg91SmsProvider({
            authKey: env.MSG91_AUTH_KEY,
            templateId: env.MSG91_OTP_TEMPLATE_ID,
            otpVariable: env.MSG91_OTP_VARIABLE,
          });
        }
        if (env.SMS_PROVIDER === 'none') {
          // Never reached: OtpService refuses code requests first when SMS is switched off.
          return {
            sendOtp: () => Promise.reject(new Error('SMS is switched off (SMS_PROVIDER=none)')),
          };
        }
        return new ConsoleSmsProvider(env.NODE_ENV);
      },
    },
  ],
  exports: [SMS_PROVIDER],
})
export class SmsModule {}
