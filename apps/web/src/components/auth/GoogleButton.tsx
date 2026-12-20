'use client';

import { authSignInWithGoogle } from '@bholtav/api-client';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { loadGoogleIdentity, type GoogleAccountsId } from '@/lib/auth/google';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { getDeviceInfo } from '@/lib/session/device';
import type { SignInResult } from '@/lib/auth/use-sign-in';

export interface GoogleButtonProps {
  clientId: string;
  /** Runs the sign-in request (shared busy / error state of the login screen). */
  run: (request: () => Promise<SignInResult>) => Promise<boolean>;
  /** Google itself failed (no ID token). */
  onProviderError: () => void;
}

/** The ID-token client may be initialised only once per page. */
let initialisedFor: string | null = null;
let credentialHandler: ((credential: string | undefined) => void) | null = null;

/**
 * Google's own "Continue with Google" button (Google Identity Services). Renders nothing if the
 * script cannot load (blocked, offline), so the other sign-in options still work.
 */
export function GoogleButton({ clientId, run, onProviderError }: GoogleButtonProps) {
  const { client } = useAuth();
  const { t, language } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const [gis, setGis] = useState<GoogleAccountsId | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  // Latest handler for Google's callback (registered once, at initialise).
  useEffect(() => {
    credentialHandler = (credential) => {
      if (credential === undefined || credential === '') {
        onProviderError();
        return;
      }
      void run(() =>
        authSignInWithGoogle({ client, body: { idToken: credential, device: getDeviceInfo() } }),
      );
    };
    return () => {
      credentialHandler = null;
    };
  }, [client, run, onProviderError]);

  useEffect(() => {
    let active = true;
    void loadGoogleIdentity().then((loaded) => {
      if (!active) return;
      if (loaded === null) {
        setUnavailable(true);
        return;
      }
      if (initialisedFor !== clientId) {
        loaded.initialize({
          client_id: clientId,
          callback: (response) => {
            credentialHandler?.(response.credential);
          },
          ux_mode: 'popup',
          auto_select: false,
          cancel_on_tap_outside: true,
          use_fedcm_for_button: true,
        });
        initialisedFor = clientId;
      }
      setGis(loaded);
    });
    return () => {
      active = false;
    };
  }, [clientId]);

  // (Re)draw the button, e.g. after a language switch.
  useEffect(() => {
    const container = containerRef.current;
    if (gis === null || container === null) return;
    container.replaceChildren();
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    gis.renderButton(container, {
      type: 'standard',
      theme: dark ? 'filled_black' : 'outline',
      size: 'large',
      text: 'continue_with',
      shape: 'rectangular',
      logo_alignment: 'center',
      width: Math.min(400, Math.max(200, Math.floor(container.clientWidth))),
      locale: language,
    });
  }, [gis, language]);

  if (unavailable) return null;
  return (
    <div
      ref={containerRef}
      aria-label={t('auth.login.google')}
      role="group"
      style={{ minHeight: 44, display: 'flex', justifyContent: 'center' }}
    />
  );
}
