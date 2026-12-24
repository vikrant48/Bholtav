'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Notice } from '@/components/Notice';
import { LOGIN_PATH, safeNextPath, withNext } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { blockUser, findOwnBlock, unblockUser } from '@/lib/moderation/moderation-api';
import styles from './Moderation.module.css';
import { ReportDialog } from './ReportDialog';

export interface UserSafetyActionsProps {
  userId: string;
  /** Display name for the confirm dialog (null: deleted account / unknown). */
  name: string | null;
  /** `buttons`: a row of buttons (public profile); `menu`: a "More options" menu (chat header). */
  variant: 'buttons' | 'menu';
  /** Called after the caller blocked (true) or unblocked (false) this user. */
  onBlockChange?: (blocked: boolean) => void;
}

/**
 * "Report user" and "Block user" / "Unblock" for another user. Whether the caller blocked them
 * comes from `GET /v1/blocks/{userId}`, which reports only the caller's own block, never one by
 * the other user. Blocking asks first and explains the effect (no contact either way, their items
 * hidden). Signed-out visitors are sent to sign-in and come back here.
 */
export function UserSafetyActions({
  userId,
  name,
  variant,
  onBlockChange,
}: UserSafetyActionsProps) {
  const { t, translateCode } = useI18n();
  const { status, session, client } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const menuRef = useRef<HTMLDetailsElement>(null);
  const viewerId = status === 'signed-in' ? (session?.user.id ?? null) : null;
  const lookupKey = viewerId === null || viewerId === userId ? null : `${viewerId}|${userId}`;
  /** The caller's own block of this user, with the viewer + user it belongs to. */
  const [own, setOwn] = useState<{ key: string; blocked: boolean } | null>(null);
  const [dialog, setDialog] = useState<'report' | 'block' | 'unblock' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<'block.blocked' | 'block.unblocked' | null>(null);

  useEffect(() => {
    if (lookupKey === null) return;
    let active = true;
    void findOwnBlock(client, userId).then((blocked) => {
      if (active && blocked !== null) setOwn({ key: lookupKey, blocked });
    });
    return () => {
      active = false;
    };
  }, [client, lookupKey, userId]);

  // Not while the session loads (the owner would see them flash); never on one's own profile.
  if (status === 'loading' || (viewerId !== null && viewerId === userId)) return null;
  const blocked = own !== null && own.key === lookupKey ? own.blocked : false;

  const open = (next: 'report' | 'block' | 'unblock') => {
    if (menuRef.current !== null) menuRef.current.open = false;
    if (viewerId === null) {
      const here = safeNextPath(`${pathname}${window.location.search}`);
      router.push(withNext(LOGIN_PATH, here));
      return;
    }
    setError(null);
    setNotice(null);
    setDialog(next);
  };

  const confirm = async () => {
    if (busy || lookupKey === null) return;
    const blocking = dialog === 'block';
    setBusy(true);
    setError(null);
    const result = blocking ? await blockUser(client, userId) : await unblockUser(client, userId);
    setBusy(false);
    if (!result.ok) {
      setError(result.key);
      return;
    }
    setOwn({ key: lookupKey, blocked: blocking });
    setDialog(null);
    setNotice(blocking ? 'block.blocked' : 'block.unblocked');
    onBlockChange?.(blocking);
  };

  const buttons = (
    <>
      <Button
        inline
        variant="secondary"
        onClick={() => {
          open('report');
        }}
      >
        {t('report.action.user')}
      </Button>
      <Button
        inline
        variant={blocked ? 'secondary' : 'danger'}
        onClick={() => {
          open(blocked ? 'unblock' : 'block');
        }}
      >
        {blocked ? t('block.action.unblock') : t('block.action.block')}
      </Button>
    </>
  );

  return (
    <>
      {variant === 'menu' ? (
        <details ref={menuRef} className={styles.menu}>
          <summary aria-label={t('chat.menu.more')}>
            <span aria-hidden="true">⋯</span>
          </summary>
          <div className={styles.menuItems}>{buttons}</div>
        </details>
      ) : (
        <div className={styles.actions} role="group" aria-label={t('profile.public.safety_label')}>
          {buttons}
        </div>
      )}
      {notice === null ? null : <Notice tone="success">{t(notice)}</Notice>}
      {dialog === 'report' ? (
        <ReportDialog
          target={{ type: 'user', userId }}
          onClose={() => {
            setDialog(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === 'block' || dialog === 'unblock'}
        title={
          dialog === 'unblock'
            ? name === null
              ? t('block.unblock_confirm.title_generic')
              : t('block.unblock_confirm.title', { name })
            : name === null
              ? t('block.confirm.title_generic')
              : t('block.confirm.title', { name })
        }
        body={dialog === 'unblock' ? t('block.unblock_confirm.body') : t('block.confirm.body')}
        confirmLabel={
          dialog === 'unblock' ? t('block.unblock_confirm.confirm') : t('block.confirm.confirm')
        }
        cancelLabel={t('common.cancel')}
        busy={busy}
        onConfirm={() => {
          void confirm();
        }}
        onCancel={() => {
          setDialog(null);
        }}
      >
        {error === null ? null : <Notice tone="error">{translateCode(error)}</Notice>}
      </ConfirmDialog>
    </>
  );
}
