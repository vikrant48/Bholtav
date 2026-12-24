'use client';

import { adminAuthLogin, adminAuthMfaSetupConfirm, adminAuthMfaVerify } from '@bholtav/api-client';
import { AdminAuthErrorCode, adminLoginSchema } from '@bholtav/validation';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { type SubmitEvent, useEffect, useState } from 'react';
import { ErrorBanner, Field, Loading } from '@/components/ui';
import { ApiError, unwrap } from '@/lib/api';
import { useAdminSessionStatus, useRestoreAdminSession } from '@/lib/auth';
import { adminSession } from '@/lib/session';
import { MfaSetup } from './mfa-setup';
import { MfaVerifyForm, type MfaVerifyInput } from './mfa-verify-form';
import { RecoveryCodes } from './recovery-codes';

type Step =
  | { kind: 'credentials' }
  | { kind: 'mfa_setup'; challengeToken: string; otpauthUri: string; secret: string }
  | { kind: 'mfa'; challengeToken: string }
  | { kind: 'recovery_codes'; codes: string[] };

/** Only same-site paths (never `//host` or a full URL) are followed after sign-in. */
export function safeNext(next: string | null): string {
  if (next === null || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) {
    return '/dashboard';
  }
  return next === '/login' ? '/dashboard' : next;
}

function CredentialsForm({
  notice,
  onResult,
}: {
  notice: string | null;
  onResult: (step: Step) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const parsed = adminLoginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setFieldError('Enter your staff email and password.');
      return;
    }
    setFieldError(null);
    setPending(true);
    try {
      const result = unwrap(
        await adminAuthLogin({ client: adminSession.publicClient, body: parsed.data }),
      );
      setPassword('');
      onResult(
        result.step === 'mfa_setup'
          ? {
              kind: 'mfa_setup',
              challengeToken: result.challengeToken,
              otpauthUri: result.otpauthUri,
              secret: result.secret,
            }
          : { kind: 'mfa', challengeToken: result.challengeToken },
      );
    } catch (caught) {
      setError(caught);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="stack" onSubmit={(event) => void submit(event)} noValidate>
      <h1>Bholtav Admin</h1>
      <p className="muted">Staff sign-in. Two-step verification is required.</p>
      {notice === null ? null : (
        <div className="banner banner-warn" role="status">
          {notice}
        </div>
      )}
      <Field label="Email">
        <input
          className="input"
          type="email"
          name="email"
          autoComplete="username"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
        />
      </Field>
      <Field label="Password" error={fieldError}>
        <input
          className="input"
          type="password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
      </Field>
      <ErrorBanner error={error} />
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? 'Signing in…' : 'Continue'}
      </button>
    </form>
  );
}

/** /login: password → 2FA setup (first time) or 2FA code → the panel. */
export function LoginScreen() {
  useRestoreAdminSession();
  const status = useAdminSessionStatus();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>({ kind: 'credentials' });
  const [notice, setNotice] = useState<string | null>(null);

  // Already signed in (refresh cookie): go straight to the panel, unless the recovery codes of a
  // fresh 2FA setup are still on screen.
  const inFlow = step.kind !== 'credentials';
  useEffect(() => {
    if (status === 'signed-in' && !inFlow) router.replace(next);
  }, [status, inFlow, router, next]);

  function restart(message: string | null) {
    setNotice(message);
    setStep({ kind: 'credentials' });
  }

  /** A used-up or expired challenge sends the user back to the password step. */
  function rethrowOrRestart(error: unknown): never {
    if (error instanceof ApiError && error.code === AdminAuthErrorCode.ChallengeInvalid) {
      restart('This sign-in has expired. Enter your password again.');
    }
    throw error;
  }

  function enter() {
    queryClient.clear();
    router.replace(next);
  }

  if (status === 'unknown') {
    return <Loading />;
  }

  switch (step.kind) {
    case 'credentials':
      return <CredentialsForm notice={notice} onResult={setStep} />;
    case 'mfa_setup':
      return (
        <MfaSetup
          otpauthUri={step.otpauthUri}
          secret={step.secret}
          onCancel={() => {
            restart(null);
          }}
          onConfirm={async (code) => {
            try {
              const result = unwrap(
                await adminAuthMfaSetupConfirm({
                  client: adminSession.publicClient,
                  body: { challengeToken: step.challengeToken, code },
                }),
              );
              setStep({ kind: 'recovery_codes', codes: result.recoveryCodes });
              adminSession.setSession(result.session);
            } catch (error) {
              rethrowOrRestart(error);
            }
          }}
        />
      );
    case 'mfa':
      return (
        <MfaVerifyForm
          onCancel={() => {
            restart(null);
          }}
          onSubmit={async (input: MfaVerifyInput) => {
            try {
              const result = unwrap(
                await adminAuthMfaVerify({
                  client: adminSession.publicClient,
                  body: { challengeToken: step.challengeToken, ...input },
                }),
              );
              adminSession.setSession(result.session);
              enter();
            } catch (error) {
              rethrowOrRestart(error);
            }
          }}
        />
      );
    case 'recovery_codes':
      return <RecoveryCodes codes={step.codes} onDone={enter} />;
  }
}
