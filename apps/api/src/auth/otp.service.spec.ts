import { ServiceUnavailableException } from '@nestjs/common';
import { AuthErrorCode } from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { testEnv } from '../../test/support/test-env.js';
import type { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { OtpService } from './otp.service.js';
import type { SmsProvider } from './sms/sms-provider.js';

describe('OtpService', () => {
  it('refuses phone codes without touching Redis or SMS when SMS is switched off', async () => {
    const sendOtp = vi.fn<SmsProvider['sendOtp']>();
    const set = vi.fn();
    const service = new OtpService(
      { set } as unknown as Redis,
      { sendOtp },
      {} as unknown as RateLimiter,
      testEnv({ SMS_PROVIDER: 'none' }),
    );

    const request = service.request('+919876543210');
    await expect(request).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(request).rejects.toThrow(AuthErrorCode.SmsUnavailable);
    expect(set).not.toHaveBeenCalled();
    expect(sendOtp).not.toHaveBeenCalled();
  });
});
