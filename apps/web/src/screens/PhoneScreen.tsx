'use client';

import { authRequestOtp } from '@bholtav/api-client';
import type { ApiErrorInfo } from '@bholtav/i18n';
import { indianMobileSchema } from '@bholtav/validation';
import { useRouter } from 'next/navigation';
import { useState, type SubmitEvent } from 'react';
import { Button, LinkButton } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { Screen, screenStyles } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { apiError } from '@/lib/api-error';
import { LOGIN_PATH, withNext } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import { readOtpFlow, saveOtpFlow } from '@/lib/auth/otp-flow';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { firstError } from '@/lib/validation';

/** Step 1 of phone sign-in: the number, then an SMS code is requested. */
export function PhoneScreen({ next }: { next: string | null }) {
  const { t, translateCode } = useI18n();
  const { client } = useAuth();
  const router = useRouter();
  // Coming back via "Change number" shows the number that was used.
  const [phone, setPhone] = useState(() => readOtpFlow()?.phone.slice(3) ?? '');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<ApiErrorInfo | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    const parsed = indianMobileSchema.safeParse(phone);
    if (!parsed.success) {
      setFieldError(firstError(parsed.error));
      return;
    }
    setFieldError(null);
    setBusy(true);
    try {
      const { data, error: requestError } = await authRequestOtp({
        client,
        body: { phone: parsed.data },
      });
      if (data === undefined) {
        setError(apiError(requestError));
        return;
      }
      saveOtpFlow({
        phone: parsed.data,
        resendAvailableAt: Date.now() + data.resendAfterSeconds * 1000,
      });
      router.push(withNext('/login/otp', next));
    } catch (thrown) {
      setError(apiError(thrown));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title={t('auth.phone.title')} subtitle={t('auth.phone.subtitle')}>
      {error === null ? null : <Notice tone="error">{translateCode(error.key)}</Notice>}
      <form
        className={screenStyles.stack}
        noValidate
        onSubmit={(event) => {
          void onSubmit(event);
        }}
      >
        <TextField
          label={t('auth.phone.label')}
          prefix="+91"
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          placeholder={t('auth.phone.placeholder')}
          value={phone}
          onChange={(event) => {
            setPhone(event.target.value);
          }}
          error={fieldError === null ? null : translateCode(fieldError)}
          maxLength={20}
          required
          autoFocus
        />
        <Button type="submit" busy={busy}>
          {t('auth.phone.send_code')}
        </Button>
        <LinkButton href={withNext(LOGIN_PATH, next)} variant="ghost">
          {t('common.back')}
        </LinkButton>
      </form>
    </Screen>
  );
}
