'use client';

import { authRequestOtp, authVerifyOtp } from '@bholtav/api-client';
import type { ApiErrorInfo } from '@bholtav/i18n';
import { OTP_LENGTH, otpCodeSchema } from '@bholtav/validation';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { Screen, screenStyles } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { useCountdown } from '@/hooks/useCountdown';
import { apiError } from '@/lib/api-error';
import { withNext } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import {
  clearOtpFlow,
  formatIndianMobile,
  readOtpFlow,
  saveOtpFlow,
  type OtpFlow,
} from '@/lib/auth/otp-flow';
import { useSignInRequest } from '@/lib/auth/use-sign-in';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { getDeviceInfo } from '@/lib/session/device';
import { firstError } from '@/lib/validation';

export interface OtpScreenProps {
  next: string | null;
  /** Clock (tests). */
  now?: () => number;
}

/** Step 2 of phone sign-in: the SMS code, with a resend timer. */
export function OtpScreen({ next, now = Date.now }: OtpScreenProps) {
  const router = useRouter();
  const [flow, setFlow] = useState<OtpFlow | null>(() => readOtpFlow());

  // Opened directly (or the tab lost its state): start again from the number.
  useEffect(() => {
    if (flow === null) router.replace(withNext('/login/phone', next));
  }, [flow, next, router]);

  if (flow === null) return null;
  return <OtpForm flow={flow} next={next} now={now} onFlowChange={setFlow} />;
}

interface OtpFormProps {
  flow: OtpFlow;
  next: string | null;
  now: () => number;
  onFlowChange: (flow: OtpFlow) => void;
}

function OtpForm({ flow, next, now, onFlowChange }: OtpFormProps) {
  const { t, translateCode, translateError } = useI18n();
  const { client } = useAuth();
  const router = useRouter();
  const { run, busy, error, setError } = useSignInRequest();
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const [resendError, setResendError] = useState<ApiErrorInfo | null>(null);
  const secondsLeft = useCountdown(flow.resendAvailableAt, now);

  const onVerify = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = otpCodeSchema.safeParse(code);
    if (!parsed.success) {
      setCodeError(firstError(parsed.error));
      return;
    }
    setCodeError(null);
    setResent(false);
    const ok = await run(() =>
      authVerifyOtp({
        client,
        body: { phone: flow.phone, code: parsed.data, device: getDeviceInfo() },
      }),
    );
    if (ok) clearOtpFlow();
  };

  const onResend = async () => {
    setResending(true);
    setResent(false);
    setResendError(null);
    setError(null);
    try {
      const { data, error: requestError } = await authRequestOtp({
        client,
        body: { phone: flow.phone },
      });
      if (data !== undefined) {
        const updated = { ...flow, resendAvailableAt: now() + data.resendAfterSeconds * 1000 };
        saveOtpFlow(updated);
        onFlowChange(updated);
        setCode('');
        setResent(true);
        return;
      }
      const info = apiError(requestError);
      setResendError(info);
      // Rate limited: wait as long as the API says before offering resend again.
      if (info.retryAfterSeconds !== undefined) {
        const updated = { ...flow, resendAvailableAt: now() + info.retryAfterSeconds * 1000 };
        saveOtpFlow(updated);
        onFlowChange(updated);
      }
    } catch (thrown) {
      setResendError(apiError(thrown));
    } finally {
      setResending(false);
    }
  };

  const shownError = error ?? resendError;

  return (
    <Screen
      title={t('auth.otp.title')}
      subtitle={t('auth.otp.subtitle', { phone: formatIndianMobile(flow.phone) })}
    >
      {shownError === null ? null : <Notice tone="error">{translateError(shownError)}</Notice>}
      {resent ? <Notice tone="success">{t('auth.otp.resent')}</Notice> : null}
      <form
        className={screenStyles.stack}
        noValidate
        onSubmit={(event) => {
          void onVerify(event);
        }}
      >
        <TextField
          label={t('auth.otp.label')}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={OTP_LENGTH}
          value={code}
          onChange={(event) => {
            setCode(event.target.value.replace(/\D/g, '').slice(0, OTP_LENGTH));
          }}
          error={codeError === null ? null : translateCode(codeError)}
          required
          autoFocus
        />
        <Button type="submit" busy={busy}>
          {busy ? t('auth.signing_in') : t('auth.otp.verify')}
        </Button>
        <Button
          variant="secondary"
          disabled={secondsLeft > 0 || busy}
          busy={resending}
          onClick={() => {
            void onResend();
          }}
        >
          {secondsLeft > 0
            ? t('auth.otp.resend_in', { seconds: secondsLeft })
            : t('auth.otp.resend')}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            router.push(withNext('/login/phone', next));
          }}
        >
          {t('auth.otp.change_number')}
        </Button>
      </form>
    </Screen>
  );
}
