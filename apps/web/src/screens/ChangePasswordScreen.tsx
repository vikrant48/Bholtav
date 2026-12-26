'use client';

import { authChangePassword } from '@bholtav/api-client';
import type { ApiErrorInfo } from '@bholtav/i18n';
import { passwordChangeSchema } from '@bholtav/validation';
import { useState, type SubmitEvent } from 'react';
import { Button, LinkButton } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { Screen, screenStyles } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { apiError } from '@/lib/api-error';
import { forgotPasswordPath } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { fieldErrors } from '@/lib/validation';

const WRONG_PASSWORD = 'auth.wrong_password';
const PASSWORD_NOT_SET = 'auth.password_not_set';
const MISMATCH = 'validation.password.mismatch';

interface FieldErrors {
  currentPassword?: string;
  newPassword?: string;
  confirm?: string;
}

/**
 * Change password (`/settings/password`) for accounts that have one. The API signs out every other
 * device; this one stays signed in.
 */
export function ChangePasswordScreen() {
  const { t, translateCode, translateError } = useI18n();
  const { client, session } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorInfo | null>(null);
  const [saved, setSaved] = useState(false);

  const back = (
    <LinkButton href="/settings" variant="ghost">
      {t('common.back')}
    </LinkButton>
  );

  // Phone, Google or Apple accounts have no password to change (Settings hides the link).
  if (session?.user.hasPassword !== true) {
    return (
      <Screen title={t('settings.password.title')}>
        <Notice>{translateCode(PASSWORD_NOT_SET)}</Notice>
        {back}
      </Screen>
    );
  }

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaved(false);
    const parsed = passwordChangeSchema.safeParse({ currentPassword, newPassword });
    const issues = parsed.success ? {} : fieldErrors(parsed.error);
    const matches = confirm === newPassword;
    setErrors({
      ...(issues.currentPassword === undefined ? {} : { currentPassword: issues.currentPassword }),
      ...(issues.newPassword === undefined ? {} : { newPassword: issues.newPassword }),
      ...(matches ? {} : { confirm: MISMATCH }),
    });
    if (!parsed.success || !matches) return;
    setError(null);
    setBusy(true);
    try {
      const { response, error: requestError } = await authChangePassword({
        client,
        body: parsed.data,
      });
      if (response?.ok === true) {
        setCurrentPassword('');
        setNewPassword('');
        setConfirm('');
        setSaved(true);
        return;
      }
      const info = apiError(requestError);
      if (info.key === WRONG_PASSWORD) setErrors({ currentPassword: WRONG_PASSWORD });
      else setError(info);
    } catch (thrown) {
      setError(apiError(thrown));
    } finally {
      setBusy(false);
    }
  };

  const fieldText = (name: keyof FieldErrors): string | null => {
    const key = errors[name] ?? (name === 'confirm' ? undefined : error?.fields[name]);
    return key === undefined ? null : translateCode(key);
  };

  return (
    <Screen title={t('settings.password.title')} subtitle={t('settings.password.subtitle')}>
      {error === null ? null : <Notice tone="error">{translateError(error)}</Notice>}
      {saved ? <Notice tone="success">{t('settings.password.saved')}</Notice> : null}
      <form
        className={screenStyles.stack}
        noValidate
        onSubmit={(event) => {
          void onSubmit(event);
        }}
      >
        <TextField
          label={t('settings.password.current_label')}
          type="password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(event) => {
            setCurrentPassword(event.target.value);
          }}
          error={fieldText('currentPassword')}
          required
        />
        <TextField
          label={t('settings.password.new_label')}
          type="password"
          autoComplete="new-password"
          value={newPassword}
          onChange={(event) => {
            setNewPassword(event.target.value);
          }}
          hint={t('auth.email.password_hint')}
          error={fieldText('newPassword')}
          required
        />
        <TextField
          label={t('settings.password.confirm_label')}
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
          {busy ? t('settings.password.saving') : t('settings.password.submit')}
        </Button>
        <LinkButton href={forgotPasswordPath(session.user.email)} variant="ghost">
          {t('settings.password.forgot')}
        </LinkButton>
        {back}
      </form>
    </Screen>
  );
}
