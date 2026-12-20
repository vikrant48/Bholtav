import type { AuthSession, DeviceInfo } from '@bholtav/api-client';
import { useCallback, useState } from 'react';
import { type ShownApiError, useApiErrorReader } from '@/lib/api-error';
import { useServices } from '@/lib/services';
import { useAuth } from './auth-context';

/** One generated-SDK sign-in call (OTP, email, Google, Apple). */
export type SignInRequest = (
  device: DeviceInfo,
) => Promise<{ data?: AuthSession; error?: unknown }>;

/**
 * Runs a sign-in request with this device's info and starts the session on success (the root
 * navigator then moves to profile setup or the tabs by itself). Resolves to null on success, or
 * to the translated error.
 */
export function useSignIn(): {
  pending: boolean;
  signIn: (request: SignInRequest) => Promise<ShownApiError | null>;
} {
  const { getDevice } = useServices();
  const { completeSignIn } = useAuth();
  const readError = useApiErrorReader();
  const [pending, setPending] = useState(false);

  const signIn = useCallback(
    async (request: SignInRequest): Promise<ShownApiError | null> => {
      setPending(true);
      try {
        const result = await request(await getDevice());
        if (result.data === undefined) return readError(result.error);
        await completeSignIn(result.data);
        return null;
      } catch (caught: unknown) {
        return readError(caught);
      } finally {
        setPending(false);
      }
    },
    [getDevice, completeSignIn, readError],
  );

  return { pending, signIn };
}
