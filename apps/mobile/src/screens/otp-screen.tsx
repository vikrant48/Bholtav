import { authVerifyOtp } from '@bholtav/api-client';
import { OTP_LENGTH, otpCodeSchema } from '@bholtav/validation';
import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { TextField } from '@/components/text-field';
import { useApiErrorReader } from '@/lib/api-error';
import { requestOtp } from '@/lib/auth/request-otp';
import { useSignIn } from '@/lib/auth/use-sign-in';
import { useI18n } from '@/lib/i18n/i18n-context';
import { formatIndianMobile } from '@/lib/phone-format';
import { useServices } from '@/lib/services';
import { useCountdown } from '@/lib/use-countdown';

export interface OtpScreenProps {
  /** Normalised phone number (+91…) the code was sent to. */
  phone: string;
  /** From the OTP request: a new code can be asked for after this many seconds. */
  resendAfterSeconds: number;
  onChangeNumber: () => void;
}

/** Enter the SMS code; resend after a countdown. */
export function OtpScreen({ phone, resendAfterSeconds, onChangeNumber }: OtpScreenProps) {
  const { t, translateCode } = useI18n();
  const { manager } = useServices();
  const readError = useApiErrorReader();
  const { pending, signIn } = useSignIn();
  const { secondsLeft, restart } = useCountdown(resendAfterSeconds);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<{ message: string; tone: 'error' | 'success' } | null>(null);
  const [resending, setResending] = useState(false);

  const verify = async () => {
    setNotice(null);
    const parsed = otpCodeSchema.safeParse(code);
    if (!parsed.success) {
      setCodeError(translateCode(parsed.error.issues[0]?.message ?? 'validation.otp_code.invalid'));
      return;
    }
    setCodeError(undefined);
    const error = await signIn((device) =>
      authVerifyOtp({ client: manager.client, body: { phone, code: parsed.data, device } }),
    );
    if (error !== null) setNotice({ message: error.message, tone: 'error' });
  };

  const resend = async () => {
    setNotice(null);
    setResending(true);
    const result = await requestOtp(manager, phone).catch((error: unknown) => ({
      ok: false as const,
      error,
    }));
    setResending(false);
    if (result.ok) {
      setCode('');
      restart(result.resendAfterSeconds);
      setNotice({ message: t('auth.otp.resent'), tone: 'success' });
      return;
    }
    const shown = readError(result.error);
    if (shown.info.retryAfterSeconds !== undefined) restart(shown.info.retryAfterSeconds);
    setNotice({ message: shown.message, tone: 'error' });
  };

  const canResend = secondsLeft === 0 && !resending && !pending;

  return (
    <Screen>
      <Heading
        title={t('auth.otp.title')}
        subtitle={t('auth.otp.subtitle', { phone: formatIndianMobile(phone) })}
      />
      {notice === null ? null : <Notice message={notice.message} tone={notice.tone} />}
      <TextField
        label={t('auth.otp.label')}
        value={code}
        onChangeText={(text) => {
          setCode(text.replace(/\D/g, '').slice(0, OTP_LENGTH));
        }}
        error={codeError}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={OTP_LENGTH}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={() => {
          void verify();
        }}
        testID="otp-input"
      />
      <View className="gap-3">
        <Button
          label={pending ? t('auth.signing_in') : t('auth.otp.verify')}
          loading={pending}
          onPress={() => {
            void verify();
          }}
        />
        <Button
          label={
            secondsLeft > 0
              ? t('auth.otp.resend_in', { seconds: secondsLeft })
              : t('auth.otp.resend')
          }
          variant="secondary"
          disabled={!canResend}
          loading={resending}
          onPress={() => {
            void resend();
          }}
          testID="otp-resend"
        />
        <Button label={t('auth.otp.change_number')} variant="ghost" onPress={onChangeNumber} />
      </View>
    </Screen>
  );
}
