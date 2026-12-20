import { authSignInWithGoogle } from '@bholtav/api-client';
import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/button';
import type { ShownApiError } from '@/lib/api-error';
import { useSignIn } from '@/lib/auth/use-sign-in';
import type { GoogleAuthConfig } from '@/lib/google-config';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useServices } from '@/lib/services';

// Closes the browser popup when Google redirects back to the app.
WebBrowser.maybeCompleteAuthSession();

/**
 * "Continue with Google": gets a Google ID token and sends it to the API.
 * Render only when `googleConfigForPlatform` returned a config (the hook throws without one).
 *
 * TODO(Step 24 – Store launch): native Google sign-in needs a development build (not Expo Go)
 * with the app's bundle ID / package name + signing certificate registered in Google Cloud, and
 * the API's GOOGLE_CLIENT_IDS must list these same client IDs.
 */
export function GoogleSignInButton({
  config,
  onError,
}: {
  config: GoogleAuthConfig;
  onError: (error: ShownApiError) => void;
}) {
  const { t } = useI18n();
  const { manager } = useServices();
  const { pending, signIn } = useSignIn();
  const [request, response, promptAsync] = Google.useIdTokenAuthRequest(config);
  const handled = useRef<unknown>(null);

  useEffect(() => {
    if (response === null || handled.current === response) return;
    handled.current = response;
    if (response.type === 'cancel' || response.type === 'dismiss') return;
    const idToken =
      response.type === 'success'
        ? (response.params.id_token ?? response.authentication?.idToken)
        : undefined;
    if (idToken === undefined) {
      onError({
        info: { key: 'auth.provider_failed', fields: {} },
        message: t('auth.provider_failed', { provider: 'Google' }),
        fieldMessages: {},
      });
      return;
    }
    void signIn((device) =>
      authSignInWithGoogle({ client: manager.client, body: { idToken, device } }),
    ).then((error) => {
      if (error !== null) onError(error);
    });
  }, [response, manager, onError, signIn, t]);

  return (
    <Button
      label={t('auth.login.google')}
      variant="secondary"
      disabled={request === null}
      loading={pending}
      onPress={() => {
        void promptAsync();
      }}
    />
  );
}
