/**
 * Sends emails (brief 8.28: Resend, behind this interface so the provider can be switched, e.g.
 * to Amazon SES, without touching business logic).
 */
export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  /** Plain-text version (shown by mail apps that do not show HTML). */
  readonly text: string;
  readonly html: string;
}

export interface EmailProvider {
  /** Sends one email. Throws if the provider did not accept it. */
  send(message: EmailMessage): Promise<void>;
}

export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');

/** Hides most of an email address for logs: `a***@example.com`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '***';
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}
