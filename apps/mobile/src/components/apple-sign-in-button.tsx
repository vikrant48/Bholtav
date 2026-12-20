import { authSignInWithApple } from '@bholtav/api-client';
import * as AppleAuthentication from 'expo-apple-authentication';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { Button } from '@/components/button';
import type { ShownApiError } from '@/lib/api-error';
import { createAppleNonce } from '@/lib/apple-nonce';
import { useSignIn } from '@/lib/auth/use-sign-in';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useServices } from '@/lib/services';

/** True on iOS devices that support Sign in with Apple (checked once, asynchronously). */
export function useAppleSignInAvailable(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    let active = true;
    AppleAuthentication.isAvailableAsync()
      .then((result) => {
        if (active) setAvailable(result);
      })
      .catch(() => {
        // Treated as unavailable: the button stays hidden.
      });
    return () => {
      active = false;
    };
  }, []);
  return available;
}

function isCancel(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ERR_REQUEST_CANCELED'
  );
}

/** "Continue with Apple" (iOS). The raw nonce goes to the API, its SHA-256 to Apple. */
export function AppleSignInButton({ onError }: { onError: (error: ShownApiError) => void }) {
  const { t } = useI18n();
  const { manager } = useServices();
  const { pending, signIn } = useSignIn();

  const providerFailed = (): ShownApiError => ({
    info: { key: 'auth.provider_failed', fields: {} },
    message: t('auth.provider_failed', { provider: 'Apple' }),
    fieldMessages: {},
  });

  const start = async () => {
    try {
      const nonce = await createAppleNonce();
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
        nonce: nonce.hashed,
      });
      const identityToken = credential.identityToken;
      if (identityToken === null) {
        onError(providerFailed());
        return;
      }
      const error = await signIn((device) =>
        authSignInWithApple({
          client: manager.client,
          body: { identityToken, nonce: nonce.raw, device },
        }),
      );
      if (error !== null) onError(error);
    } catch (error: unknown) {
      if (!isCancel(error)) onError(providerFailed());
    }
  };

  return (
    <Button
      label={t('auth.login.apple')}
      variant="secondary"
      loading={pending}
      onPress={() => {
        void start();
      }}
    />
  );
}
