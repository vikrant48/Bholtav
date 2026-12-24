'use client';

import {
  authDeleteAccount,
  authSignOutEverywhere,
  profileGet,
  profileUpdate,
} from '@bholtav/api-client';
import type { SupportedLanguage } from '@bholtav/validation';
import { useState } from 'react';
import { Button, LinkButton } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { LanguageSelect } from '@/components/LanguageSelect';
import { Notice } from '@/components/Notice';
import { Screen, screenStyles } from '@/components/Screen';
import { MyTrustCard } from '@/components/trust/MyTrustCard';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatIndianMobile } from '@/lib/auth/otp-flow';
import { useI18n } from '@/lib/i18n/I18nProvider';

type Busy = null | 'sign-out' | 'sign-out-everywhere' | 'delete' | 'language';

const REAUTH_CODE = 'auth.reauthentication_required';

/**
 * Profile tab: who is signed in, their own Trust Score with how to raise it, edit profile,
 * language, sign out and account deletion.
 */
export function AccountScreen() {
  const { t, translateCode, language, setLanguage } = useI18n();
  const { session, profile, client, setProfile, signOut, endSession } = useAuth();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const user = session?.user;
  const identity =
    user?.phone !== null && user?.phone !== undefined
      ? formatIndianMobile(user.phone)
      : (user?.email ?? '');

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
    <Screen title={t('account.title')}>
      <p className={screenStyles.subtitle}>{t('account.signed_in_as', { identity })}</p>
      {error === null ? null : <Notice tone="error">{translateCode(error)}</Notice>}
      {user === undefined ? null : <MyTrustCard userId={user.id} />}
      <div className={screenStyles.stack}>
        <LinkButton href="/profile/edit" variant="secondary">
          {t('account.edit_profile')}
        </LinkButton>
        <LinkButton href="/my-listings" variant="secondary">
          {t('myListings.title')}
        </LinkButton>
        <LinkButton href="/orders" variant="secondary">
          {t('orders.link')}
        </LinkButton>
        <LinkButton href="/settings/secure-pay" variant="secondary">
          {t('payout.link')}
        </LinkButton>
        <LinkButton href="/favorites" variant="secondary">
          {t('nav.favorites')}
        </LinkButton>
        <LinkButton href="/saved-searches" variant="secondary">
          {t('nav.saved_searches')}
        </LinkButton>
        <LinkButton href="/alerts" variant="secondary">
          {t('nav.alerts')}
        </LinkButton>
        <LinkButton href="/recently-viewed" variant="secondary">
          {t('nav.recently_viewed')}
        </LinkButton>
        <LinkButton href="/settings/notifications" variant="secondary">
          {t('settings.notifications.link')}
        </LinkButton>
        <LinkButton href="/settings/blocked" variant="secondary">
          {t('block.list.link')}
        </LinkButton>
        <LanguageSelect
          label={t('account.language')}
          value={language}
          onChange={(next) => {
            void onLanguage(next);
          }}
        />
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
