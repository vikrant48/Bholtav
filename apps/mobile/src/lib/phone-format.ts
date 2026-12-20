/**
 * Shows a normalised Indian mobile number (`+919876543210`) as `+91 98765 43210`.
 * Anything else is returned unchanged.
 */
export function formatIndianMobile(e164: string): string {
  const match = /^\+91(\d{5})(\d{5})$/.exec(e164);
  if (match === null) return e164;
  return `+91 ${match[1] ?? ''} ${match[2] ?? ''}`;
}
