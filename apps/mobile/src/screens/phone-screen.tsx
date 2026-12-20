import { indianMobileSchema } from '@bholtav/validation';
import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { TextField } from '@/components/text-field';
import { useApiErrorReader } from '@/lib/api-error';
import { requestOtp } from '@/lib/auth/request-otp';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useServices } from '@/lib/services';

export interface PhoneScreenProps {
  /** The code was sent to `phone` (normalised to +91…). */
  onCodeSent: (phone: string, resendAfterSeconds: number) => void;
  onBack: () => void;
}

/** Asks for the mobile number and sends the sign-in code by SMS. */
export function PhoneScreen({ onCodeSent, onBack }: PhoneScreenProps) {
  const { t, translateCode } = useI18n();
  const { manager } = useServices();
  const readError = useApiErrorReader();
  const [input, setInput] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    setFormError(null);
    const parsed = indianMobileSchema.safeParse(input);
    if (!parsed.success) {
      setFieldError(translateCode(parsed.error.issues[0]?.message ?? 'validation.phone.invalid'));
      return;
    }
    setFieldError(undefined);
    setPending(true);
    const result = await requestOtp(manager, parsed.data).catch((error: unknown) => ({
      ok: false as const,
      error,
    }));
    setPending(false);
    if (result.ok) {
      onCodeSent(parsed.data, result.resendAfterSeconds);
      return;
    }
    const shown = readError(result.error);
    const phoneError = shown.fieldMessages.phone;
    if (phoneError === undefined) setFormError(shown.message);
    else setFieldError(phoneError);
  };

  return (
    <Screen>
      <Heading title={t('auth.phone.title')} subtitle={t('auth.phone.subtitle')} />
      {formError === null ? null : <Notice message={formError} />}
      <TextField
        label={t('auth.phone.label')}
        placeholder={t('auth.phone.placeholder')}
        prefix="+91"
        value={input}
        onChangeText={setInput}
        error={fieldError}
        keyboardType="phone-pad"
        textContentType="telephoneNumber"
        autoComplete="tel"
        autoFocus
        returnKeyType="done"
        onSubmitEditing={() => {
          void submit();
        }}
      />
      <View className="gap-3">
        <Button
          label={t('auth.phone.send_code')}
          loading={pending}
          onPress={() => {
            void submit();
          }}
        />
        <Button label={t('common.back')} variant="ghost" onPress={onBack} />
      </View>
    </Screen>
  );
}
