/**
 * Sends sign-in codes by SMS (brief §8.2: MSG91, behind this interface so the provider can be
 * switched, e.g. to Twilio, without touching business logic).
 */
export interface SmsProvider {
  /** Sends `code` to `phone` (E.164). Throws if the provider did not accept the message. */
  sendOtp(phone: string, code: string): Promise<void>;
}

export const SMS_PROVIDER = Symbol('SMS_PROVIDER');

/** Hides most digits of a phone number for logs: `+91******3210`. */
export function maskPhone(phone: string): string {
  return phone.length <= 7
    ? '***'
    : `${phone.slice(0, 3)}${'*'.repeat(phone.length - 7)}${phone.slice(-4)}`;
}
