import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { AppleSignInButton, useAppleSignInAvailable } from '@/components/apple-sign-in-button';
import { Button } from '@/components/button';
import { GoogleSignInButton } from '@/components/google-sign-in-button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { errorMessage, type ShownApiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-context';
import type { GoogleAuthConfig } from '@/lib/google-config';
import { useI18n } from '@/lib/i18n/i18n-context';

export interface LoginScreenProps {
  /** Google config for this platform, or null to hide the Google button. */
  google: GoogleAuthConfig | null;
  /** Opens phone sign-in; undefined hides it (SMS not set up yet). */
  onPhone: (() => void) | undefined;
  onEmail: () => void;
}

/** Sign-in options: phone first (most prominent), then Google, Apple and email. */
export function LoginScreen({ google, onPhone, onEmail }: LoginScreenProps) {
  const { t, known, translateCode, language } = useI18n();
  const { restriction } = useAuth();
  const appleAvailable = useAppleSignInAvailable();
  const [error, setError] = useState<ShownApiError | null>(null);
  const onProviderError = useCallback((next: ShownApiError) => {
    setError(next);
  }, []);

  return (
    <Screen>
      <View className="flex-1 justify-center gap-8">
        <Heading
          title={t('auth.login.title')}
          subtitle={t(onPhone === undefined ? 'auth.login.subtitle_email' : 'auth.login.subtitle')}
        />
        {restriction === null || error !== null ? null : (
          // The session ended because the account is suspended or banned (Step 20).
          <Notice
            message={errorMessage(
              {
                key: restriction.code,
                ...(restriction.until === null ? {} : { until: restriction.until }),
              },
              known,
              translateCode,
              language,
            )}
          />
        )}
        {error === null ? null : <Notice message={error.message} />}
        <View className="gap-3">
          {onPhone === undefined ? null : (
            <>
              <Button label={t('auth.login.phone')} onPress={onPhone} />
              <Text className="py-1 text-center text-sm text-text-muted dark:text-text-muted-dark">
                {t('common.or')}
              </Text>
            </>
          )}
          {google === null ? null : (
            <GoogleSignInButton config={google} onError={onProviderError} />
          )}
          {appleAvailable ? <AppleSignInButton onError={onProviderError} /> : null}
          <Button
            label={t('auth.login.email')}
            variant={onPhone === undefined ? 'primary' : 'secondary'}
            onPress={onEmail}
          />
        </View>
        <Text className="text-center text-sm text-text-muted dark:text-text-muted-dark">
          {t('auth.login.terms')}
        </Text>
      </View>
    </Screen>
  );
}
