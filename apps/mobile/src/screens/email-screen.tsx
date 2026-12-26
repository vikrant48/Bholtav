import { authRegisterWithEmail, authSignInWithEmail } from '@bholtav/api-client';
import { emailSchema, loginPasswordSchema, passwordSchema } from '@bholtav/validation';
import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { TextField } from '@/components/text-field';
import { useSignIn } from '@/lib/auth/use-sign-in';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useServices } from '@/lib/services';

type Mode = 'sign-in' | 'register';

interface FieldErrors {
  email?: string | undefined;
  password?: string | undefined;
}

/** Email + password: sign in to an existing account, or create one. */
export function EmailScreen({
  onBack,
  onForgotPassword,
}: {
  onBack: () => void;
  /** "Forgot password?" (sign-in mode), with the email typed so far. */
  onForgotPassword: (email: string) => void;
}) {
  const { t, translateCode } = useI18n();
  const { manager } = useServices();
  const { pending, signIn } = useSignIn();
  const [mode, setMode] = useState<Mode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const registering = mode === 'register';

  const submit = async () => {
    setFormError(null);
    const parsedEmail = emailSchema.safeParse(email);
    const parsedPassword = (registering ? passwordSchema : loginPasswordSchema).safeParse(password);
    const errors: FieldErrors = {
      email: parsedEmail.success
        ? undefined
        : translateCode(parsedEmail.error.issues[0]?.message ?? 'validation.email.invalid'),
      password: parsedPassword.success
        ? undefined
        : translateCode(parsedPassword.error.issues[0]?.message ?? 'validation.invalid'),
    };
    setFieldErrors(errors);
    if (!parsedEmail.success || !parsedPassword.success) return;

    const body = { email: parsedEmail.data, password: parsedPassword.data };
    const error = await signIn((device) =>
      registering
        ? authRegisterWithEmail({ client: manager.client, body: { ...body, device } })
        : authSignInWithEmail({ client: manager.client, body: { ...body, device } }),
    );
    if (error === null) return;
    const { email: emailError, password: passwordError } = error.fieldMessages;
    if (emailError !== undefined || passwordError !== undefined) {
      setFieldErrors({ email: emailError, password: passwordError });
    } else {
      setFormError(error.message);
    }
  };

  const onSubmit = () => {
    void submit();
  };

  return (
    <Screen>
      <Heading title={registering ? t('auth.email.register_title') : t('auth.email.title')} />
      {formError === null ? null : <Notice message={formError} />}
      <TextField
        label={t('auth.email.email_label')}
        value={email}
        onChangeText={setEmail}
        error={fieldErrors.email}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType={registering ? 'emailAddress' : 'username'}
        returnKeyType="next"
      />
      <TextField
        label={t('auth.email.password_label')}
        value={password}
        onChangeText={setPassword}
        error={fieldErrors.password}
        hint={registering ? t('auth.email.password_hint') : undefined}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete={registering ? 'new-password' : 'current-password'}
        textContentType={registering ? 'newPassword' : 'password'}
        returnKeyType="done"
        onSubmitEditing={onSubmit}
      />
      <View className="gap-3">
        <Button
          label={
            pending
              ? t('auth.signing_in')
              : registering
                ? t('auth.email.register')
                : t('auth.email.sign_in')
          }
          loading={pending}
          onPress={onSubmit}
        />
        {registering ? null : (
          <Button
            label={t('auth.email.forgot')}
            variant="ghost"
            disabled={pending}
            onPress={() => {
              onForgotPassword(email.trim());
            }}
          />
        )}
        <Button
          label={
            registering ? t('auth.email.switch_to_sign_in') : t('auth.email.switch_to_register')
          }
          variant="ghost"
          onPress={() => {
            setMode(registering ? 'sign-in' : 'register');
            setFieldErrors({});
            setFormError(null);
          }}
        />
        <Button label={t('common.back')} variant="ghost" onPress={onBack} />
      </View>
    </Screen>
  );
}
