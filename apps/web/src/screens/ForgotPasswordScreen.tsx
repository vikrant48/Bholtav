'use client';

import { authForgotPassword } from '@bholtav/api-client';
import type { ApiErrorInfo } from '@bholtav/i18n';
import { passwordForgotSchema } from '@bholtav/validation';
import { useState, type SubmitEvent } from 'react';
import { Button, LinkButton } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { Screen, screenStyles } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { apiError } from '@/lib/api-error';
import { EMAIL_SIGN_IN_PATH } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { fieldErrors } from '@/lib/validation';

interface Sent {
  email: string;
  minutes: number;
}

/**
 * "Forgot password?" (`/forgot-password`): emails a link to choose a new password. The API answers
 * the same whether or not an account uses the address, so the page never tells who has one.
 */
export function ForgotPasswordScreen({ initialEmail }: { initialEmail: string }) {
  const { t, translateCode, translateError } = useI18n();
  const { client, status } = useAuth();
  const [email, setEmail] = useState(initialEmail);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorInfo | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);

  // Opened from Settings while signed in: go back there, not to the sign-in page.
  const back =
    status === 'signed-in'
      ? { href: '/settings/password', label: t('common.back') }
      : { href: EMAIL_SIGN_IN_PATH, label: t('auth.forgot.back_to_sign_in') };

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = passwordForgotSchema.safeParse({ email });
    if (!parsed.success) {
      setEmailError(fieldErrors(parsed.error).email ?? 'validation.invalid');
      return;
    }
    setEmailError(null);
    setError(null);
    setBusy(true);
    try {
      const { data, error: requestError } = await authForgotPassword({
        client,
        body: parsed.data,
      });
      if (data === undefined) {
        setError(apiError(requestError));
        return;
      }
      setSent({ email: parsed.data.email, minutes: data.expiresInMinutes });
    } catch (thrown) {
      setError(apiError(thrown));
    } finally {
      setBusy(false);
    }
  };

  if (sent !== null) {
    return (
      <Screen title={t('auth.forgot.sent_title')}>
        <Notice tone="success">
          {t('auth.forgot.sent_body', { email: sent.email, minutes: sent.minutes })}
        </Notice>
        <LinkButton href={back.href} variant="secondary">
          {back.label}
        </LinkButton>
      </Screen>
    );
  }

  const emailText = emailError ?? error?.fields.email;

  return (
    <Screen title={t('auth.forgot.title')} subtitle={t('auth.forgot.subtitle')}>
      {error === null ? null : <Notice tone="error">{translateError(error)}</Notice>}
      <form
        className={screenStyles.stack}
        noValidate
        onSubmit={(event) => {
          void onSubmit(event);
        }}
      >
        <TextField
          label={t('auth.email.email_label')}
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
          error={emailText === undefined ? null : translateCode(emailText)}
          required
          autoFocus
        />
        <Button type="submit" busy={busy}>
          {busy ? t('auth.forgot.sending') : t('auth.forgot.send')}
        </Button>
        <LinkButton href={back.href} variant="ghost">
          {back.label}
        </LinkButton>
      </form>
    </Screen>
  );
}
