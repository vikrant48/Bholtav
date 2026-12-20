'use client';

import { profileGet, type MyProfile } from '@bholtav/api-client';
import { useEffect, useState } from 'react';
import { Button, LinkButton } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { Screen, screenStyles } from '@/components/Screen';
import { ProfileForm } from '@/components/profile/ProfileForm';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | { status: 'ready'; profile: MyProfile };

/** Edit profile: the same form as setup, filled in from GET /v1/me/profile. */
export function ProfileEditScreen({ geolocation }: { geolocation?: Geolocation }) {
  const { t, translateCode } = useI18n();
  const { client } = useAuth();
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    void profileGet({ client }).then(({ data, error }) => {
      if (!active) return;
      setState(
        data === undefined
          ? { status: 'error', key: apiError(error).key }
          : { status: 'ready', profile: data },
      );
    });
    return () => {
      active = false;
    };
  }, [client, attempt]);

  return (
    <Screen title={t('profile.edit.title')}>
      {state.status === 'loading' ? (
        <p role="status">{t('common.loading')}</p>
      ) : state.status === 'error' ? (
        <div className={screenStyles.stack}>
          <Notice tone="error">{translateCode(state.key)}</Notice>
          <Button
            onClick={() => {
              setState({ status: 'loading' });
              setAttempt((value) => value + 1);
            }}
          >
            {t('common.retry')}
          </Button>
        </div>
      ) : (
        <>
          {saved ? <Notice tone="success">{t('profile.saved')}</Notice> : null}
          <ProfileForm
            initial={state.profile}
            submitLabel="common.save"
            onSaved={() => {
              setSaved(true);
              return true;
            }}
            {...(geolocation === undefined ? {} : { geolocation })}
          />
        </>
      )}
      <LinkButton href="/profile" variant="ghost">
        {t('common.back')}
      </LinkButton>
    </Screen>
  );
}
