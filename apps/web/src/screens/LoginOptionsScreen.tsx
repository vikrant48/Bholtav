'use client';

import { useCallback, useState } from 'react';
import { AppleButton } from '@/components/auth/AppleButton';
import { GoogleButton } from '@/components/auth/GoogleButton';
import { LinkButton } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { Screen, screenStyles } from '@/components/Screen';
import { withNext } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useSignInRequest } from '@/lib/auth/use-sign-in';
import { useI18n } from '@/lib/i18n/I18nProvider';

export interface SignInProviders {
  /** Google web client ID, or null to hide the button. */
  googleClientId: string | null;
  /** Sign in with Apple configuration, or null to hide the button. */
  apple: { serviceId: string; redirectUri: string } | null;
  /** Phone OTP sign-in (false until SMS is set up on the API). */
  phone: boolean;
}

export interface LoginOptionsScreenProps extends SignInProviders {
  next: string | null;
}

/** Sign-in choices: phone first (most users), then Google, Apple and email. */
export function LoginOptionsScreen({
  next,
  googleClientId,
  apple,
  phone,
}: LoginOptionsScreenProps) {
  const { t, translateError } = useI18n();
  const { notice, restriction } = useAuth();
  const { run, busy, error } = useSignInRequest();
  const [providerError, setProviderError] = useState<string | null>(null);

  const onGoogleError = useCallback(() => {
    setProviderError('Google');
  }, []);
  const onAppleError = useCallback(() => {
    setProviderError('Apple');
  }, []);
  const runProvider = useCallback(
    (request: Parameters<typeof run>[0]) => {
      setProviderError(null);
      return run(request);
    },
    [run],
  );

  return (
    <Screen
      title={t('auth.login.title')}
      subtitle={t(phone ? 'auth.login.subtitle' : 'auth.login.subtitle_email')}
    >
      {notice === null ? null : <Notice>{t(notice)}</Notice>}
      {restriction === null || error !== null ? null : (
        // The session ended because the account is suspended or banned (Step 20).
        <Notice tone="error">
          {translateError({ key: restriction.code, until: restriction.until })}
        </Notice>
      )}
      {error === null ? null : <Notice tone="error">{translateError(error)}</Notice>}
      {providerError === null ? null : (
        <Notice tone="error">{t('auth.provider_failed', { provider: providerError })}</Notice>
      )}
      {busy ? (
        <p role="status" className={screenStyles.fine}>
          {t('auth.signing_in')}
        </p>
      ) : null}
      <div className={screenStyles.stack}>
        {phone ? (
          <>
            <LinkButton href={withNext('/login/phone', next)}>{t('auth.login.phone')}</LinkButton>
            <div className={screenStyles.divider}>{t('common.or')}</div>
          </>
        ) : null}
        {googleClientId === null ? null : (
          <GoogleButton
            clientId={googleClientId}
            run={runProvider}
            onProviderError={onGoogleError}
          />
        )}
        {apple === null ? null : (
          <AppleButton
            serviceId={apple.serviceId}
            redirectUri={apple.redirectUri}
            busy={busy}
            run={runProvider}
            onProviderError={onAppleError}
          />
        )}
        <LinkButton href={withNext('/login/email', next)} variant={phone ? 'secondary' : 'primary'}>
          {t('auth.login.email')}
        </LinkButton>
      </div>
      <p className={screenStyles.fine}>{t('auth.login.terms')}</p>
    </Screen>
  );
}
