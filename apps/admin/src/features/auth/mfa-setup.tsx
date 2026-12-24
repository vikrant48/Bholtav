'use client';

import { totpCodeSchema } from '@bholtav/validation';
import { type SubmitEvent, useState } from 'react';
import { ErrorBanner, Field } from '@/components/ui';
import { QrCode } from './qr-code';

/** Groups a base32 secret in fours for typing it into an app. */
export function groupSecret(secret: string): string {
  return secret.replace(/(.{4})/g, '$1 ').trim();
}

/** First sign-in of a staff member: scan the QR code (or type the secret) and confirm a code. */
export function MfaSetup({
  otpauthUri,
  secret,
  onConfirm,
  onCancel,
}: {
  otpauthUri: string;
  secret: string;
  onConfirm: (code: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [code, setCode] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const parsed = totpCodeSchema.safeParse(code);
    if (!parsed.success) {
      setFieldError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setFieldError(null);
    setPending(true);
    try {
      await onConfirm(parsed.data);
    } catch (caught) {
      setError(caught);
      setCode('');
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="stack" onSubmit={(event) => void submit(event)} noValidate>
      <h1>Set up two-step verification</h1>
      <p className="muted">
        Every staff account needs an authenticator app (for example Google Authenticator, Microsoft
        Authenticator or 1Password). Scan this code with the app.
      </p>
      <QrCode value={otpauthUri} label="QR code for your authenticator app" />
      <details>
        <summary>Can&apos;t scan? Enter this key instead</summary>
        <p className="code">{groupSecret(secret)}</p>
        <p className="muted">Time-based, 6 digits, 30 seconds.</p>
      </details>
      <Field label="Code from the app" error={fieldError}>
        <input
          className="input"
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
          }}
        />
      </Field>
      <ErrorBanner error={error} />
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? 'Checking…' : 'Turn on two-step verification'}
      </button>
      <button type="button" className="btn-link" onClick={onCancel}>
        Start again
      </button>
    </form>
  );
}
