import { type MessageKey, resolveLanguage, translate } from '@bholtav/i18n';
import { PASSWORD_RESET_LINK_MINUTES } from '@bholtav/validation';
import type { EmailMessage } from '../email/email-provider.js';

/*
 * The password emails (brief 8.28), in the recipient's language (packages/i18n). Plain text plus
 * a simple HTML version with inline styles (mail apps ignore style sheets). They never contain
 * the password, and the reset link is the only secret in them.
 */

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

const PARAGRAPH = 'margin:0 0 16px;font-size:15px;line-height:1.5;color:#1f2937;';
const MUTED = 'margin:24px 0 0;font-size:13px;line-height:1.5;color:#6b7280;';
const BUTTON =
  'display:inline-block;padding:12px 20px;border-radius:8px;background:#0f766e;color:#ffffff;' +
  'font-size:15px;font-weight:600;text-decoration:none;';

function html(language: string, body: string): string {
  return (
    `<!doctype html><html lang="${escapeHtml(language)}"><body style="margin:0;padding:24px;` +
    `background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;"><div style="max-width:520px;` +
    `margin:0 auto;padding:24px;background:#ffffff;border-radius:12px;">${body}</div></body></html>`
  );
}

function paragraph(text: string, style = PARAGRAPH): string {
  return `<p style="${style}">${escapeHtml(text)}</p>`;
}

/** "Forgot password?": the link to choose a new password. */
export function passwordResetEmail(stored: string, to: string, link: string): EmailMessage {
  const language = resolveLanguage(stored);
  const t = (key: MessageKey, params?: Record<string, string | number>) =>
    translate(language, key, params);
  const expiry = t('email.password_reset.expiry', { minutes: PASSWORD_RESET_LINK_MINUTES });
  return {
    to,
    subject: t('email.password_reset.subject'),
    text: [
      t('email.password_reset.intro'),
      `${t('email.password_reset.action')}: ${link}`,
      expiry,
      t('email.password_reset.ignore'),
      '',
      t('email.footer'),
    ].join('\n\n'),
    html: html(
      language,
      paragraph(t('email.password_reset.intro')) +
        `<p style="margin:0 0 16px;"><a href="${escapeHtml(link)}" style="${BUTTON}">` +
        `${escapeHtml(t('email.password_reset.action'))}</a></p>` +
        paragraph(expiry) +
        paragraph(t('email.password_reset.ignore')) +
        paragraph(t('email.footer'), MUTED),
    ),
  };
}

/** Sent after a password change or reset, so the owner notices one they did not make. */
export function passwordChangedEmail(
  stored: string,
  to: string,
  changedAt: Date,
  forgotPasswordUrl: string,
): EmailMessage {
  const language = resolveLanguage(stored);
  const t = (key: MessageKey, params?: Record<string, string | number>) =>
    translate(language, key, params);
  const date = new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
    timeZoneName: 'short',
  }).format(changedAt);
  return {
    to,
    subject: t('email.password_changed.subject'),
    text: [
      t('email.password_changed.intro', { date }),
      `${t('email.password_changed.not_you')} ${forgotPasswordUrl}`,
      '',
      t('email.footer'),
    ].join('\n\n'),
    html: html(
      language,
      paragraph(t('email.password_changed.intro', { date })) +
        `<p style="${PARAGRAPH}">${escapeHtml(t('email.password_changed.not_you'))} ` +
        `<a href="${escapeHtml(forgotPasswordUrl)}">${escapeHtml(forgotPasswordUrl)}</a></p>` +
        paragraph(t('email.footer'), MUTED),
    ),
  };
}
