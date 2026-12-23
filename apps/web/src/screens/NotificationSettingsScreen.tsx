'use client';

import {
  notificationSettingsGet,
  notificationSettingsUpdate,
  type Client,
  type NotificationSettings,
} from '@bholtav/api-client';
import { updateNotificationSettingsSchema } from '@bholtav/validation';
import { useEffect, useId, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import styles from '@/components/notifications/NotificationSettings.module.css';
import { Notice } from '@/components/Notice';
import { Screen, screenStyles } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import {
  minutesToTime,
  PUSH_SWITCHES,
  settingsChanges,
  timeToMinutes,
  timeZoneOptions,
} from '@/lib/notifications/settings';
import { firstError } from '@/lib/validation';

type LoadResult = { ok: true; settings: NotificationSettings } | { ok: false; key: string };

async function loadSettings(client: Client): Promise<LoadResult> {
  try {
    const { data, error } = await notificationSettingsGet({ client });
    if (data === undefined) return { ok: false, key: apiError(error).key };
    return { ok: true, settings: data };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

type State =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | { status: 'ready'; saved: NotificationSettings; edited: NotificationSettings };

/**
 * Notification settings (Step 16): push per category and quiet hours. The website itself gets no
 * push (Expo only): these settings apply to the mobile app, and the Alerts list always shows
 * every alert. Only what changed is sent (a partial update).
 */
export function NotificationSettingsScreen() {
  const { t, translateCode } = useI18n();
  const { client } = useAuth();
  const timezoneId = useId();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    let active = true;
    void loadSettings(client).then((result) => {
      if (!active) return;
      setState(
        result.ok
          ? { status: 'ready', saved: result.settings, edited: result.settings }
          : { status: 'error', key: result.key },
      );
    });
    return () => {
      active = false;
    };
  }, [client, reload]);

  const edit = (change: (current: NotificationSettings) => NotificationSettings) => {
    setSavedNotice(false);
    setError(null);
    setState((current) =>
      current.status === 'ready' ? { ...current, edited: change(current.edited) } : current,
    );
  };

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (state.status !== 'ready') return;
    setError(null);
    setSavedNotice(false);
    const changes = settingsChanges(state.saved, state.edited);
    if (changes === null) {
      setSavedNotice(true);
      return;
    }
    const parsed = updateNotificationSettingsSchema.safeParse(changes);
    if (!parsed.success) {
      setError(firstError(parsed.error));
      return;
    }
    setBusy(true);
    try {
      const { data, error: saveError } = await notificationSettingsUpdate({
        client,
        body: parsed.data,
      });
      if (data === undefined) {
        setError(apiError(saveError).key);
        return;
      }
      setState({ status: 'ready', saved: data, edited: data });
      setSavedNotice(true);
    } catch (thrown) {
      setError(apiError(thrown).key);
    } finally {
      setBusy(false);
    }
  };

  if (state.status === 'loading') {
    return (
      <Screen title={t('settings.notifications.title')}>
        <p role="status">{t('common.loading')}</p>
      </Screen>
    );
  }

  if (state.status === 'error') {
    return (
      <Screen title={t('settings.notifications.title')}>
        <Notice tone="error">{translateCode(state.key)}</Notice>
        <Button
          inline
          variant="secondary"
          onClick={() => {
            setState({ status: 'loading' });
            setReload((value) => value + 1);
          }}
        >
          {t('common.retry')}
        </Button>
      </Screen>
    );
  }

  const { edited } = state;
  const quiet = edited.quietHours;

  return (
    <Screen title={t('settings.notifications.title')} subtitle={t('settings.notifications.intro')}>
      <Notice>{t('settings.notifications.web_note')}</Notice>
      <form
        className={screenStyles.stack}
        noValidate
        onSubmit={(event) => {
          void onSubmit(event);
        }}
      >
        <fieldset className={styles.fieldset} disabled={busy}>
          <legend className={styles.legend}>{t('settings.notifications.push_section')}</legend>
          {PUSH_SWITCHES.map(({ category, key }) => (
            <label key={category} className={styles.switch}>
              <input
                type="checkbox"
                checked={edited.push[key]}
                onChange={(event) => {
                  const checked = event.target.checked;
                  edit((current) => ({ ...current, push: { ...current.push, [key]: checked } }));
                }}
              />
              <span className={styles.switchText}>
                <span className={styles.switchTitle}>
                  {t(`settings.notifications.category.${category}.title`)}
                </span>
                <span className={styles.description}>
                  {t(`settings.notifications.category.${category}.description`)}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        <fieldset className={styles.fieldset} disabled={busy}>
          <legend className={styles.legend}>{t('settings.notifications.quiet_hours.title')}</legend>
          <p className={styles.description}>
            {t('settings.notifications.quiet_hours.description')}
          </p>
          <label className={styles.switch}>
            <input
              type="checkbox"
              checked={quiet.enabled}
              onChange={(event) => {
                const enabled = event.target.checked;
                edit((current) => ({
                  ...current,
                  quietHours: { ...current.quietHours, enabled },
                }));
              }}
            />
            <span className={styles.switchTitle}>
              {t('settings.notifications.quiet_hours.enabled')}
            </span>
          </label>
          {quiet.enabled ? (
            <>
              <div className={styles.times}>
                <TextField
                  type="time"
                  step={60}
                  required
                  label={t('settings.notifications.quiet_hours.from')}
                  value={minutesToTime(quiet.startMinute)}
                  onChange={(event) => {
                    const minutes = timeToMinutes(event.target.value);
                    if (minutes === null) return;
                    edit((current) => ({
                      ...current,
                      quietHours: { ...current.quietHours, startMinute: minutes },
                    }));
                  }}
                />
                <TextField
                  type="time"
                  step={60}
                  required
                  label={t('settings.notifications.quiet_hours.to')}
                  value={minutesToTime(quiet.endMinute)}
                  onChange={(event) => {
                    const minutes = timeToMinutes(event.target.value);
                    if (minutes === null) return;
                    edit((current) => ({
                      ...current,
                      quietHours: { ...current.quietHours, endMinute: minutes },
                    }));
                  }}
                />
              </div>
              <div className={styles.switchText}>
                <label className={styles.switchTitle} htmlFor={timezoneId}>
                  {t('settings.notifications.quiet_hours.timezone')}
                </label>
                <select
                  id={timezoneId}
                  className={styles.select}
                  value={quiet.timezone}
                  onChange={(event) => {
                    const timezone = event.target.value;
                    edit((current) => ({
                      ...current,
                      quietHours: { ...current.quietHours, timezone },
                    }));
                  }}
                >
                  {timeZoneOptions(quiet.timezone).map((zone) => (
                    <option key={zone} value={zone}>
                      {zone}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : null}
        </fieldset>

        {error === null ? null : <Notice tone="error">{translateCode(error)}</Notice>}
        {savedNotice ? <Notice tone="success">{t('settings.notifications.saved')}</Notice> : null}
        <Button type="submit" busy={busy}>
          {busy ? t('common.saving') : t('common.save')}
        </Button>
      </form>
    </Screen>
  );
}
