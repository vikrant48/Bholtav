import { type AuthSessionManager, authRequestOtp } from '@bholtav/api-client';

export type RequestOtpResult =
  { ok: true; resendAfterSeconds: number } | { ok: false; error: unknown };

/** POST /v1/auth/otp/request for a normalised (+91) phone number. */
export async function requestOtp(
  manager: AuthSessionManager,
  phone: string,
): Promise<RequestOtpResult> {
  const { data, error } = await authRequestOtp({ client: manager.client, body: { phone } });
  if (data !== undefined) return { ok: true, resendAfterSeconds: data.resendAfterSeconds };
  return { ok: false, error };
}
