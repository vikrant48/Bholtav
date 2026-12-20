import { e164IndianMobileSchema } from '@bholtav/validation';
import { z } from 'zod';

/**
 * The phone sign-in in progress, kept in sessionStorage (this tab only, gone when it closes) so the
 * number never appears in a URL or in browser history.
 */
export const OTP_FLOW_KEY = 'bholtav.otp_flow';

const otpFlowSchema = z.object({
  phone: e164IndianMobileSchema,
  /** Epoch milliseconds when "Resend code" becomes available. */
  resendAvailableAt: z.number().int().nonnegative(),
});

export type OtpFlow = z.output<typeof otpFlowSchema>;

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function readOtpFlow(store: Storage | null = storage()): OtpFlow | null {
  try {
    const raw = store?.getItem(OTP_FLOW_KEY) ?? null;
    if (raw === null) return null;
    const parsed = otpFlowSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveOtpFlow(flow: OtpFlow, store: Storage | null = storage()): void {
  try {
    store?.setItem(OTP_FLOW_KEY, JSON.stringify(flow));
  } catch {
    // Storage blocked: the OTP page sends the user back to enter the number again.
  }
}

export function clearOtpFlow(store: Storage | null = storage()): void {
  try {
    store?.removeItem(OTP_FLOW_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** `+919876543210` → `+91 98765 43210` for display. */
export function formatIndianMobile(e164: string): string {
  const match = /^\+91(\d{5})(\d{5})$/.exec(e164);
  return match === null ? e164 : `+91 ${match[1] ?? ''} ${match[2] ?? ''}`;
}
