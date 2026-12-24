'use client';

import { recoveryCodeSchema, totpCodeSchema } from '@bholtav/validation';
import { type SubmitEvent, useState } from 'react';
import { ErrorBanner, Field } from '@/components/ui';

export type MfaVerifyInput = { code: string } | { recoveryCode: string };

/**
 * The second sign-in step: a 6-digit authenticator code, or (after "Use a recovery code") one of
 * the one-time recovery codes. Input is checked with the shared Zod schemas before it is sent.
 */
export function MfaVerifyForm({
  onSubmit,
  onCancel,
}: {
  onSubmit: (input: MfaVerifyInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [value, setValue] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const parsed = useRecovery
      ? recoveryCodeSchema.safeParse(value)
      : totpCodeSchema.safeParse(value);
    if (!parsed.success) {
      setFieldError(
        useRecovery
          ? 'Enter a recovery code like abcde-fghij.'
          : 'Enter the 6-digit code from your authenticator app.',
      );
      return;
    }
    setFieldError(null);
    setPending(true);
    try {
      await onSubmit(useRecovery ? { recoveryCode: parsed.data } : { code: parsed.data });
    } catch (caught) {
      setError(caught);
      setValue('');
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="stack" onSubmit={(event) => void submit(event)} noValidate>
      <h1>Two-step verification</h1>
      <p className="muted">
        {useRecovery
          ? 'Enter one of your recovery codes. Each code works only once.'
          : 'Enter the 6-digit code from your authenticator app.'}
      </p>
      <Field label={useRecovery ? 'Recovery code' : 'Authenticator code'} error={fieldError}>
        <input
          className="input"
          name={useRecovery ? 'recoveryCode' : 'code'}
          autoComplete="one-time-code"
          inputMode={useRecovery ? 'text' : 'numeric'}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
          }}
        />
      </Field>
      <ErrorBanner error={error} />
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? 'Checking…' : 'Verify'}
      </button>
      <div className="row">
        <button
          type="button"
          className="btn-link"
          onClick={() => {
            setUseRecovery((current) => !current);
            setValue('');
            setFieldError(null);
            setError(null);
          }}
        >
          {useRecovery ? 'Use an authenticator code' : 'Use a recovery code'}
        </button>
        <button type="button" className="btn-link" onClick={onCancel}>
          Start again
        </button>
      </div>
    </form>
  );
}
