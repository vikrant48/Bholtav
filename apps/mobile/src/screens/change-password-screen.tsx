import { authChangePassword } from '@bholtav/api-client';
import { AuthErrorCode, passwordChangeSchema } from '@bholtav/validation';
import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { TextField } from '@/components/text-field';
import { useApiErrorReader } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-context';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useServices } from '@/lib/services';
import { issueKeysByField } from '@/lib/zod-issues';

interface FieldErrors {
  currentPassword?: string | undefined;
  newPassword?: string | undefined;
  confirmPassword?: string | undefined;
}

/**
 * Change password (`/change-password`, from Settings, for accounts with a password): the current
 * password, the new one twice. The API signs out the account's other devices; this one stays
 * signed in.
 */
export function ChangePasswordScreen({
  onBack,
  onForgotPassword,
}: {
  onBack?: () => void;
  /** "Forgot your current password?" with the account's email (null when it has none). */
  onForgotPassword: (email: string | null) => void;
}) {
  const { t, translateCode } = useI18n();
  const { manager } = useServices();
  const { user } = useAuth();
  const readError = useApiErrorReader();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  const showError = (error: unknown) => {
    const shown = readError(error);
    if (shown.info.key === AuthErrorCode.WrongPassword) {
      setFieldErrors({ currentPassword: shown.message });
      return;
    }
    const { currentPassword: currentError, newPassword: newError } = shown.fieldMessages;
    if (currentError !== undefined || newError !== undefined) {
      setFieldErrors({ currentPassword: currentError, newPassword: newError });
    } else {
      setFormError(shown.message);
    }
  };

  const submit = async () => {
    if (pending) return;
    setFormError(null);
    setSaved(false);
    const parsed = passwordChangeSchema.safeParse({ currentPassword, newPassword });
    const keys = parsed.success ? {} : issueKeysByField(parsed.error);
    const errors: FieldErrors = {
      currentPassword:
        keys.currentPassword === undefined ? undefined : translateCode(keys.currentPassword),
      newPassword: keys.newPassword === undefined ? undefined : translateCode(keys.newPassword),
      confirmPassword:
        confirmPassword === newPassword ? undefined : t('validation.password.mismatch'),
    };
    setFieldErrors(errors);
    if (!parsed.success || errors.confirmPassword !== undefined) return;

    setPending(true);
    try {
      const { error, response } = await authChangePassword({
        client: manager.client,
        body: parsed.data,
      });
      if (response?.ok === true) {
        setSaved(true);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      } else {
        showError(error);
      }
    } catch (caught: unknown) {
      showError(caught);
    } finally {
      setPending(false);
    }
  };

  const onSubmit = () => {
    void submit();
  };

  return (
    <Screen>
      {onBack === undefined ? null : (
        <View className="flex-row">
          <Button label={t('common.back')} variant="ghost" onPress={onBack} />
        </View>
      )}
      <Heading title={t('settings.password.title')} subtitle={t('settings.password.subtitle')} />
      {formError === null ? null : <Notice message={formError} />}
      {saved ? <Notice tone="success" message={t('settings.password.saved')} /> : null}
      <TextField
        label={t('settings.password.current_label')}
        value={currentPassword}
        onChangeText={setCurrentPassword}
        error={fieldErrors.currentPassword}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="next"
      />
      <TextField
        label={t('settings.password.new_label')}
        value={newPassword}
        onChangeText={setNewPassword}
        error={fieldErrors.newPassword}
        hint={t('auth.email.password_hint')}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="next"
      />
      <TextField
        label={t('settings.password.confirm_label')}
        value={confirmPassword}
        onChangeText={setConfirmPassword}
        error={fieldErrors.confirmPassword}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="done"
        onSubmitEditing={onSubmit}
      />
      <View className="gap-3">
        <Button
          label={pending ? t('settings.password.saving') : t('settings.password.submit')}
          loading={pending}
          onPress={onSubmit}
        />
        <Button
          label={t('settings.password.forgot')}
          variant="ghost"
          onPress={() => {
            onForgotPassword(user?.email ?? null);
          }}
        />
      </View>
    </Screen>
  );
}
