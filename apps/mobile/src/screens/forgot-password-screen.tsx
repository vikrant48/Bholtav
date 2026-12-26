import { authForgotPassword } from '@bholtav/api-client';
import { passwordForgotSchema } from '@bholtav/validation';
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

interface SentLink {
  email: string;
  /** The emailed link stops working after this many minutes. */
  minutes: number;
}

/**
 * "Forgot password?": emails a link to choose a new password. The link opens the website's reset
 * page, so the app only asks for the email. The API gives the same answer whether or not an
 * account uses the address.
 */
export function ForgotPasswordScreen({
  initialEmail = '',
  onBack,
}: {
  /** Filled in from the sign-in screen or the signed-in account. */
  initialEmail?: string;
  onBack: () => void;
}) {
  const { t, translateCode } = useI18n();
  const { manager } = useServices();
  const { status } = useAuth();
  const readError = useApiErrorReader();
  const [email, setEmail] = useState(initialEmail);
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState<SentLink | null>(null);

  const showError = (error: unknown) => {
    const shown = readError(error);
    const emailError = shown.fieldMessages.email;
    if (emailError === undefined) setFormError(shown.message);
    else setFieldError(emailError);
  };

  const submit = async () => {
    if (pending) return;
    setFormError(null);
    const parsed = passwordForgotSchema.safeParse({ email });
    if (!parsed.success) {
      setFieldError(
        translateCode(issueKeysByField(parsed.error).email ?? 'validation.email.invalid'),
      );
      return;
    }
    setFieldError(undefined);
    setPending(true);
    try {
      const { data, error } = await authForgotPassword({
        client: manager.client,
        body: parsed.data,
      });
      if (data === undefined) showError(error);
      else setSent({ email: parsed.data.email, minutes: data.expiresInMinutes });
    } catch (caught: unknown) {
      showError(caught);
    } finally {
      setPending(false);
    }
  };

  const onSubmit = () => {
    void submit();
  };

  if (sent !== null) {
    return (
      <Screen>
        <Heading title={t('auth.forgot.sent_title')} />
        <Notice
          tone="success"
          message={t('auth.forgot.sent_body', { email: sent.email, minutes: sent.minutes })}
        />
        <Button
          // Opened from Settings (signed in) there is no sign-in screen to go back to.
          label={status === 'signed-out' ? t('auth.forgot.back_to_sign_in') : t('common.back')}
          onPress={onBack}
        />
      </Screen>
    );
  }

  return (
    <Screen>
      <Heading title={t('auth.forgot.title')} subtitle={t('auth.forgot.subtitle')} />
      {formError === null ? null : <Notice message={formError} />}
      <TextField
        label={t('auth.email.email_label')}
        value={email}
        onChangeText={setEmail}
        error={fieldError}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
        returnKeyType="send"
        onSubmitEditing={onSubmit}
      />
      <View className="gap-3">
        <Button
          label={pending ? t('auth.forgot.sending') : t('auth.forgot.send')}
          loading={pending}
          onPress={onSubmit}
        />
        <Button label={t('common.back')} variant="ghost" onPress={onBack} />
      </View>
    </Screen>
  );
}
