'use client';

import {
  authDeleteAccount,
  authSignOutEverywhere,
  profileGet,
  profileUpdate,
} from '@bholtav/api-client';
import type { SupportedLanguage } from '@bholtav/validation';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { LanguageSelect } from '@/components/LanguageSelect';
import { Notice } from '@/components/Notice';
import { Screen, screenStyles } from '@/components/Screen';
import { SettingsLink, SettingsPanel, SettingsSection } from '@/components/SettingsList';
import { ThemeSelect } from '@/components/ThemeSelect';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { useThemePreference } from '@/lib/theme';

type Busy = null | 'sign-out' | 'sign-out-everywhere' | 'delete' | 'language';

const REAUTH_CODE = 'auth.reauthentication_required';

/**
 * Settings (`/settings`): account (profile, password, Secure Pay), preferences (language, theme),
 * notifications, privacy and safety (blocked users), sign-out and account deletion.
 */
export function SettingsScreen() {
  const { t, translateCode, language, setLanguage } = useI18n();
  const { preference, setPreference } = useThemePreference();
  const { profile, session, client, setProfile, signOut, endSession } = useAuth();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const onLanguage = async (next: SupportedLanguage) => {
    setLanguage(next);
    setError(null);
    setBusy('language');
    try {
      let current = profile;
      if (current === null) {
        const loaded = await profileGet({ client });
        if (loaded.data === undefined) {
          setError(apiError(loaded.error).key);
          return;
        }
        current = loaded.data;
      }
      const { data, error: saveError } = await profileUpdate({
        client,
        body: {
          displayName: current.displayName,
          defaultLocation: current.defaultLocation,
          defaultLocality: current.defaultLocality,
          preferredLanguage: next,
        },
      });
      if (data === undefined) setError(apiError(saveError).key);
      else setProfile(data);
    } catch (thrown) {
      setError(apiError(thrown).key);
    } finally {
      setBusy(null);
    }
  };

  const onSignOut = async () => {
    setBusy('sign-out');
    try {
      await signOut();
    } finally {
      setBusy(null);
    }
  };

  const onSignOutEverywhere = async () => {
    setError(null);
    setBusy('sign-out-everywhere');
    try {
      const { response, error: requestError } = await authSignOutEverywhere({ client });
      // 401: this session had already ended, which is the goal anyway.
      if (response !== undefined && (response.ok || response.status === 401)) {
        await endSession();
      } else {
        setError(apiError(requestError).key);
      }
    } catch (thrown) {
      setError(apiError(thrown).key);
    } finally {
      setBusy(null);
    }
  };

  const onDelete = async () => {
    setDeleteError(null);
    setBusy('delete');
    try {
      const { response, error: requestError } = await authDeleteAccount({ client });
      if (response?.ok === true) {
        setConfirmOpen(false);
        await endSession('account.deleted');
        return;
      }
      const info = apiError(requestError);
      if (response?.status === 403 && info.key === REAUTH_CODE) {
        // The last sign-in is too old: sign in again, then delete.
        setConfirmOpen(false);
        await signOut('account.delete_reauth');
        return;
      }
      setDeleteError(info.key);
    } catch (thrown) {
      setDeleteError(apiError(thrown).key);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen title={t('settings.title')}>
      {error === null ? null : <Notice tone="error">{translateCode(error)}</Notice>}
      <SettingsSection title={t('settings.section.account')}>
        <SettingsLink href="/profile/edit" label={t('account.edit_profile')} />
        {session?.user.hasPassword === true ? (
          <SettingsLink href="/settings/password" label={t('settings.password.link')} />
        ) : null}
        <SettingsLink href="/settings/secure-pay" label={t('payout.link')} />
      </SettingsSection>
      <SettingsSection title={t('settings.section.preferences')}>
        <SettingsPanel>
          <LanguageSelect
            label={t('account.language')}
            value={language}
            onChange={(next) => {
              void onLanguage(next);
            }}
          />
          <ThemeSelect
            label={t('settings.theme.label')}
            value={preference}
            onChange={setPreference}
          />
        </SettingsPanel>
      </SettingsSection>
      <SettingsSection title={t('settings.section.notifications')}>
        <SettingsLink href="/settings/notifications" label={t('settings.notifications.link')} />
      </SettingsSection>
      <SettingsSection title={t('settings.section.privacy')}>
        <SettingsLink href="/settings/blocked" label={t('block.list.link')} />
      </SettingsSection>
      <div className={screenStyles.stack}>
        <Button
          variant="secondary"
          busy={busy === 'sign-out'}
          disabled={busy !== null}
          onClick={() => {
            void onSignOut();
          }}
        >
          {busy === 'sign-out' ? t('account.signing_out') : t('account.sign_out')}
        </Button>
        <Button
          variant="secondary"
          busy={busy === 'sign-out-everywhere'}
          disabled={busy !== null}
          onClick={() => {
            void onSignOutEverywhere();
          }}
        >
          {t('account.sign_out_everywhere')}
        </Button>
        <Button
          variant="danger"
          disabled={busy !== null}
          onClick={() => {
            setDeleteError(null);
            setConfirmOpen(true);
          }}
        >
          {t('account.delete')}
        </Button>
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title={t('account.delete_title')}
        body={t('account.delete_body')}
        confirmLabel={busy === 'delete' ? t('account.deleting') : t('account.delete_confirm')}
        cancelLabel={t('common.cancel')}
        busy={busy === 'delete'}
        onConfirm={() => {
          void onDelete();
        }}
        onCancel={() => {
          setConfirmOpen(false);
        }}
      >
        {deleteError === null ? null : <Notice tone="error">{translateCode(deleteError)}</Notice>}
      </ConfirmDialog>
    </Screen>
  );
}
