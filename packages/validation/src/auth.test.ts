import { describe, expect, it } from 'vitest';
import {
  appleSignInSchema,
  authSessionSchema,
  deviceInfoSchema,
  emailLoginSchema,
  emailRegisterSchema,
  MAX_PASSWORD_LENGTH,
  otpCodeSchema,
  otpVerifySchema,
  passwordChangeSchema,
  passwordForgotSchema,
  passwordResetSchema,
  passwordSchema,
  refreshRequestSchema,
} from './auth.js';
import { ValidationMessage } from './messages.js';

const device = { installationId: 'install-abc-123', platform: 'android' };

function firstMessage(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues[0]?.message;
}

describe('passwordSchema', () => {
  it('accepts 12+ characters, counting Hindi and emoji as one each, without trimming', () => {
    expect(passwordSchema.parse('correct horse')).toBe('correct horse');
    expect(passwordSchema.parse('  spaced out  ')).toBe('  spaced out  ');
    expect(passwordSchema.safeParse('नमस्ते दुनिया 🙂').success).toBe(true);
  });

  it('reports missing, short and long passwords with their own keys', () => {
    expect(firstMessage(passwordSchema.safeParse(undefined))).toBe(
      ValidationMessage.PasswordRequired,
    );
    expect(firstMessage(passwordSchema.safeParse(''))).toBe(ValidationMessage.PasswordRequired);
    expect(firstMessage(passwordSchema.safeParse('short'))).toBe(
      ValidationMessage.PasswordTooShort,
    );
    expect(firstMessage(passwordSchema.safeParse('x'.repeat(MAX_PASSWORD_LENGTH + 1)))).toBe(
      ValidationMessage.PasswordTooLong,
    );
  });
});

describe('otpCodeSchema', () => {
  it('accepts exactly six digits', () => {
    expect(otpCodeSchema.parse(' 012345 ')).toBe('012345');
    for (const bad of ['12345', '1234567', '12a456', '١٢٣٤٥٦', 123456]) {
      expect(firstMessage(otpCodeSchema.safeParse(bad))).toBe(ValidationMessage.OtpCodeInvalid);
    }
  });
});

describe('deviceInfoSchema', () => {
  it('accepts a device and rejects bad installation IDs and unknown keys', () => {
    expect(deviceInfoSchema.parse({ ...device, name: ' Pixel 9 ' })).toEqual({
      ...device,
      name: 'Pixel 9',
    });
    expect(firstMessage(deviceInfoSchema.safeParse({ ...device, installationId: 'short' }))).toBe(
      ValidationMessage.InstallationIdInvalid,
    );
    expect(
      deviceInfoSchema.safeParse({ ...device, installationId: 'has spaces in it' }).success,
    ).toBe(false);
    expect(deviceInfoSchema.safeParse({ ...device, extra: 1 }).success).toBe(false);
  });
});

describe('sign-in requests', () => {
  it('normalise phone numbers and email addresses', () => {
    expect(otpVerifySchema.parse({ phone: '98765 43210', code: '123456', device }).phone).toBe(
      '+919876543210',
    );
    expect(
      emailRegisterSchema.parse({ email: ' A@Example.COM ', password: 'a long password', device })
        .email,
    ).toBe('a@example.com');
  });

  it('does not apply the password policy at login', () => {
    expect(
      emailLoginSchema.safeParse({ email: 'a@example.com', password: 'old', device }).success,
    ).toBe(true);
  });

  it('requires a nonce for Apple', () => {
    const token = 'x'.repeat(100);
    expect(appleSignInSchema.safeParse({ identityToken: token, device }).success).toBe(false);
    expect(
      appleSignInSchema.safeParse({ identityToken: token, nonce: 'n'.repeat(32), device }).success,
    ).toBe(true);
  });

  it('allows an empty refresh body (web clients use the cookie)', () => {
    expect(refreshRequestSchema.parse({})).toEqual({});
    expect(refreshRequestSchema.safeParse({ refreshToken: 'short' }).success).toBe(false);
  });
});

describe('password reset and change requests', () => {
  const token = 'A'.repeat(42) + '_';

  it('normalise the email address of "Forgot password?"', () => {
    expect(passwordForgotSchema.parse({ email: ' Asha@Example.COM ' })).toEqual({
      email: 'asha@example.com',
    });
  });

  it('accept only a 43-character base64url token and apply the password policy', () => {
    expect(passwordResetSchema.parse({ token, password: 'a long passphrase' })).toEqual({
      token,
      password: 'a long passphrase',
    });
    expect(
      firstMessage(passwordResetSchema.safeParse({ token: `${token}=`, password: 'x'.repeat(12) })),
    ).toBe(ValidationMessage.TokenInvalid);
    expect(firstMessage(passwordResetSchema.safeParse({ token, password: 'short' }))).toBe(
      ValidationMessage.PasswordTooShort,
    );
  });

  it('check only the new password against the policy when changing it', () => {
    expect(
      passwordChangeSchema.safeParse({ currentPassword: 'old', newPassword: 'x'.repeat(12) })
        .success,
    ).toBe(true);
    expect(
      firstMessage(passwordChangeSchema.safeParse({ currentPassword: 'old', newPassword: 'new' })),
    ).toBe(ValidationMessage.PasswordTooShort);
  });
});

describe('authSessionSchema', () => {
  it('makes the refresh token optional (web) and strips unknown fields', () => {
    const session = {
      user: {
        id: '01936f3e-8a5b-7c2d-9e1f-0a1b2c3d4e5f',
        role: 'user',
        phone: '+919876543210',
        email: null,
        emailVerified: false,
        hasPassword: false,
        profileComplete: false,
        createdAt: '2026-12-20T10:00:00.000Z',
        passwordHash: '$argon2id$secret',
      },
      accessToken: 'a.b.c',
      accessTokenExpiresAt: '2026-12-20T10:15:00.000Z',
      refreshTokenExpiresAt: '2027-01-19T10:00:00.000Z',
      isNewUser: true,
    };
    const parsed = authSessionSchema.parse(session);
    expect(parsed.refreshToken).toBeUndefined();
    expect(parsed.user).not.toHaveProperty('passwordHash');
  });
});
