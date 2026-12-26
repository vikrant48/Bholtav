'use client';

import { authRegisterWithEmail, authSignInWithEmail } from '@bholtav/api-client';
import { emailSchema, loginPasswordSchema, passwordSchema } from '@bholtav/validation';
import { useState, type SubmitEvent } from 'react';
import { Button, LinkButton } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { Screen, screenStyles } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { forgotPasswordPath, LOGIN_PATH, withNext } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useSignInRequest } from '@/lib/auth/use-sign-in';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { getDeviceInfo } from '@/lib/session/device';
import { firstError } from '@/lib/validation';

export type EmailMode = 'sign-in' | 'register';

interface FieldErrors {
  email?: string;
  password?: string;
}

/** Email + password: sign in to an existing account, or create one. */
export function EmailScreen({ next }: { next: string | null }) {
  const { t, translateCode, translateError } = useI18n();
  const { client } = useAuth();
  const { run, busy, error, setError } = useSignInRequest();
  const [mode, setMode] = useState<EmailMode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const registering = mode === 'register';

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsedEmail = emailSchema.safeParse(email);
    const parsedPassword = (registering ? passwordSchema : loginPasswordSchema).safeParse(password);
    const errors: FieldErrors = {
      ...(parsedEmail.success ? {} : { email: firstError(parsedEmail.error) }),
      ...(parsedPassword.success ? {} : { password: firstError(parsedPassword.error) }),
    };
    setFieldErrors(errors);
    if (!parsedEmail.success || !parsedPassword.success) return;
    const body = {
      email: parsedEmail.data,
      password: parsedPassword.data,
      device: getDeviceInfo(),
    };
    await run(() =>
      registering ? authRegisterWithEmail({ client, body }) : authSignInWithEmail({ client, body }),
    );
  };

  const serverField = (name: keyof FieldErrors): string | undefined => error?.fields[name];
  const fieldText = (name: keyof FieldErrors): string | null => {
    const key = fieldErrors[name] ?? serverField(name);
    return key === undefined ? null : translateCode(key);
  };

  return (
    <Screen title={registering ? t('auth.email.register_title') : t('auth.email.title')}>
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
          error={fieldText('email')}
          required
          autoFocus
        />
        <TextField
          label={t('auth.email.password_label')}
          type="password"
          autoComplete={registering ? 'new-password' : 'current-password'}
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
          {...(registering ? { hint: t('auth.email.password_hint') } : {})}
          error={fieldText('password')}
          required
        />
        <Button type="submit" busy={busy}>
          {busy
            ? t('auth.signing_in')
            : registering
              ? t('auth.email.register')
              : t('auth.email.sign_in')}
        </Button>
        {registering ? null : (
          <LinkButton href={forgotPasswordPath(email)} variant="ghost">
            {t('auth.email.forgot')}
          </LinkButton>
        )}
        <Button
          variant="ghost"
          onClick={() => {
            setMode(registering ? 'sign-in' : 'register');
            setFieldErrors({});
            setError(null);
          }}
        >
          {registering ? t('auth.email.switch_to_sign_in') : t('auth.email.switch_to_register')}
        </Button>
        <LinkButton href={withNext(LOGIN_PATH, next)} variant="ghost">
          {t('common.back')}
        </LinkButton>
      </form>
    </Screen>
  );
}
