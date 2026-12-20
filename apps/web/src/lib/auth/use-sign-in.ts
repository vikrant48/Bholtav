'use client';

import type { AuthSession } from '@bholtav/api-client';
import type { ApiErrorInfo } from '@bholtav/i18n';
import { useCallback, useState } from 'react';
import { apiError } from '../api-error';
import { useAuth } from './AuthProvider';

/** The part of an SDK result a sign-in needs. */
export interface SignInResult {
  data?: AuthSession;
  error?: unknown;
}

/**
 * Runs one sign-in request (OTP, email, Google, Apple) and starts the session it returns. The
 * route guard then moves the user on (profile setup for new accounts, else `next` or home).
 */
export function useSignInRequest() {
  const { signIn } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorInfo | null>(null);

  const run = useCallback(
    async (request: () => Promise<SignInResult>): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        const result = await request();
        if (result.data !== undefined) {
          await signIn(result.data);
          return true;
        }
        setError(apiError(result.error));
        return false;
      } catch (thrown) {
        setError(apiError(thrown));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [signIn],
  );

  return { run, busy, error, setError };
}
