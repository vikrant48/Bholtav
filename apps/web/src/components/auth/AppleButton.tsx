'use client';

import { authSignInWithApple } from '@bholtav/api-client';
import { useEffect, useState } from 'react';
import { Button } from '@/components/Button';
import {
  canUseAppleSignIn,
  createRawNonce,
  isAppleCancel,
  loadAppleId,
  sha256Hex,
  type AppleIdAuth,
} from '@/lib/auth/apple';
import { useAuth } from '@/lib/auth/AuthProvider';
import type { SignInResult } from '@/lib/auth/use-sign-in';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { getDeviceInfo } from '@/lib/session/device';

export interface AppleButtonProps {
  serviceId: string;
  redirectUri: string;
  busy: boolean;
  run: (request: () => Promise<SignInResult>) => Promise<boolean>;
  onProviderError: () => void;
}

/**
 * "Continue with Apple" (Sign in with Apple JS, popup). Each attempt uses a fresh random nonce:
 * Apple gets its SHA-256, the API gets the raw value and checks the token's nonce claim.
 */
export function AppleButton({
  serviceId,
  redirectUri,
  busy,
  run,
  onProviderError,
}: AppleButtonProps) {
  const { client } = useAuth();
  const { t } = useI18n();
  const [apple, setApple] = useState<AppleIdAuth | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  // Hashing the nonce needs crypto.subtle, which exists only in secure contexts.
  const supported = canUseAppleSignIn();

  useEffect(() => {
    if (!supported) return;
    let active = true;
    void loadAppleId().then((loaded) => {
      if (!active) return;
      if (loaded === null) setUnavailable(true);
      else setApple(loaded);
    });
    return () => {
      active = false;
    };
  }, [supported]);

  if (!supported || unavailable) return null;

  const onClick = async () => {
    if (apple === null) return;
    const rawNonce = createRawNonce();
    let identityToken: string;
    try {
      apple.init({
        clientId: serviceId,
        scope: 'name email',
        redirectURI: redirectUri,
        usePopup: true,
        nonce: await sha256Hex(rawNonce),
      });
      const response = await apple.signIn();
      identityToken = response.authorization.id_token;
    } catch (error) {
      if (!isAppleCancel(error)) onProviderError();
      return;
    }
    await run(() =>
      authSignInWithApple({
        client,
        body: { identityToken, nonce: rawNonce, device: getDeviceInfo() },
      }),
    );
  };

  return (
    <Button
      variant="secondary"
      disabled={apple === null}
      busy={busy}
      onClick={() => {
        void onClick();
      }}
    >
      {t('auth.login.apple')}
    </Button>
  );
}
