'use client';

import { authResetPassword } from '@bholtav/api-client';
import type { ApiErrorInfo } from '@bholtav/i18n';
import { passwordResetSchema, passwordResetTokenSchema } from '@bholtav/validation';
import { useEffect, useState, useSyncExternalStore, type SubmitEvent } from 'react';
import { Button, LinkButton } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { Screen, screenStyles } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { apiError } from '@/lib/api-error';
import { EMAIL_SIGN_IN_PATH, FORGOT_PASSWORD_PATH } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { fieldErrors } from '@/lib/validation';

/** The link expired, was used, or a newer link replaced it. */
const LINK_INVALID = 'auth.reset_link_invalid';
const MISMATCH = 'validation.password.mismatch';

interface FieldErrors {
  password?: string;
  confirm?: string;
}

/** The token in the link's fragment (`#token=…`), or null when it is missing or malformed. */
export function resetTokenFromHash(hash: string): string | null {
  const parsed = passwordResetTokenSchema.safeParse(
    new URLSearchParams(hash.replace(/^#/, '')).get('token'),
  );
  return parsed.success ? parsed.data : null;
}

const noSubscription = () => () => undefined;

/**
 * Choose a new password through the emailed link (`/reset-password#token=…`). The fragment exists
 * only in the browser, so the form is shown once the page runs there (a loading state while it is
 * server-rendered and hydrated).
 */
export function ResetPasswordScreen() {
  const { t } = useI18n();
  const inBrowser = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  if (!inBrowser) {
    return (
      <Screen title={t('auth.reset.title')}>
        <p role="status">{t('common.loading')}</p>
      </Screen>
    );
  }
  return <ResetPasswordFlow />;
}

function ResetPasswordFlow() {
  const { t, translateCode, translateError } = useI18n();
  const { client, endSession } = useAuth();
  // Read once and kept in memory only.
  const [token] = useState(() => resetTokenFromHash(window.location.hash));
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorInfo | null>(null);
  const [done, setDone] = useState(false);

  // Remove the token from the address bar (and this history entry), so it is not left behind in a
  // copied address, a bookmark or the back button.
  useEffect(() => {
    const { hash, pathname, search } = window.location;
    if (hash !== '') window.history.replaceState(null, '', `${pathname}${search}`);
  }, []);

  if (token === null) {
    return (
      <Screen title={t('auth.reset.title')}>
        <Notice tone="error">{t('auth.reset.link_incomplete')}</Notice>
        <LinkButton href={FORGOT_PASSWORD_PATH}>{t('auth.reset.request_new')}</LinkButton>
      </Screen>
    );
  }

  if (done) {
    return (
      <Screen title={t('auth.reset.done_title')}>
        <Notice tone="success">{t('auth.reset.done_body')}</Notice>
        <LinkButton href={EMAIL_SIGN_IN_PATH}>{t('auth.reset.sign_in')}</LinkButton>
      </Screen>
    );
  }

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = passwordResetSchema.safeParse({ token, password });
    const issues = parsed.success ? {} : fieldErrors(parsed.error);
    const matches = confirm === password;
    setErrors({
      ...(issues.password === undefined ? {} : { password: issues.password }),
      ...(matches ? {} : { confirm: MISMATCH }),
    });
    if (!parsed.success || !matches) return;
    setError(null);
    setBusy(true);
    try {
      const { response, error: requestError } = await authResetPassword({
        client,
        body: parsed.data,
      });
      if (response?.ok === true) {
        // The reset signed the account out on every device. If this browser was signed in, its
        // session is already revoked on the server: forget it here (and in the other tabs) without
        // calling sign-out, which would only be refused.
        await endSession();
        setDone(true);
        return;
      }
      setError(apiError(requestError));
    } catch (thrown) {
      setError(apiError(thrown));
    } finally {
      setBusy(false);
    }
  };

  const linkInvalid =
    error !== null && (error.key === LINK_INVALID || error.fields.token !== undefined);
  const fieldText = (name: keyof FieldErrors): string | null => {
    const key = errors[name] ?? (name === 'password' ? error?.fields.password : undefined);
    return key === undefined ? null : translateCode(key);
  };

  return (
    <Screen title={t('auth.reset.title')} subtitle={t('auth.reset.subtitle')}>
      {error === null ? null : (
        <div className={screenStyles.stack}>
          <Notice tone="error">{translateError(error)}</Notice>
          {linkInvalid ? (
            <LinkButton href={FORGOT_PASSWORD_PATH} variant="secondary">
              {t('auth.reset.request_new')}
            </LinkButton>
          ) : null}
        </div>
      )}
      <form
        className={screenStyles.stack}
        noValidate
        onSubmit={(event) => {
          void onSubmit(event);
        }}
      >
        <TextField
          label={t('auth.reset.password_label')}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
          hint={t('auth.email.password_hint')}
          error={fieldText('password')}
          required
          autoFocus
        />
        <TextField
          label={t('auth.reset.confirm_label')}
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(event) => {
            setConfirm(event.target.value);
          }}
          error={fieldText('confirm')}
          required
        />
        <Button type="submit" busy={busy}>
          {busy ? t('auth.reset.saving') : t('auth.reset.submit')}
        </Button>
      </form>
    </Screen>
  );
}
