'use client';

import { savedSearchesCreate } from '@bholtav/api-client';
import { SAVED_SEARCH_NAME_MAX, savedSearchNameSchema } from '@bholtav/validation';
import { useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import { Dialog } from '@/components/Dialog';
import styles from '@/components/favorites/Favorites.module.css';
import { Notice } from '@/components/Notice';
import { TextField } from '@/components/TextField';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { firstError } from '@/lib/validation';

export interface SaveSearchDialogProps {
  /** Suggested name (the search text, the category…). */
  defaultName: string;
  /** The search, as GET /v1/search/listings parameters without paging. */
  params: Readonly<Record<string, string>>;
  onClose: () => void;
  /** Called once saved, with whether alerts are on. */
  onSaved: (alertsEnabled: boolean) => void;
}

/** "Save this search": a name (prefilled) and an alerts switch, then POST /v1/me/saved-searches. */
export function SaveSearchDialog({ defaultName, params, onClose, onSaved }: SaveSearchDialogProps) {
  const { t, translateCode } = useI18n();
  const { client } = useAuth();
  const [name, setName] = useState(defaultName);
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = savedSearchNameSchema.safeParse(name);
    if (!parsed.success) {
      setNameError(firstError(parsed.error));
      return;
    }
    setNameError(null);
    setError(null);
    setBusy(true);
    try {
      const { data, error: failure } = await savedSearchesCreate({
        client,
        body: { name: parsed.data, params: { ...params }, alertsEnabled },
      });
      if (data !== undefined) {
        onSaved(data.alertsEnabled);
        return;
      }
      const info = apiError(failure);
      if (info.fields.name !== undefined) setNameError(info.fields.name);
      else setError(info.key);
    } catch (thrown) {
      setError(apiError(thrown).key);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={t('savedSearches.save_title')} closeLabel={t('common.close')} onClose={onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          void onSubmit(event);
        }}
      >
        <TextField
          label={t('savedSearches.name_label')}
          placeholder={t('savedSearches.name_placeholder')}
          hint={t('savedSearches.name_hint')}
          error={nameError === null ? null : translateCode(nameError)}
          value={name}
          maxLength={SAVED_SEARCH_NAME_MAX * 2}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <label className={styles.toggle}>
          <input
            type="checkbox"
            checked={alertsEnabled}
            onChange={(event) => {
              setAlertsEnabled(event.target.checked);
            }}
          />
          {t('savedSearches.alerts_label')}
        </label>
        {error === null ? null : <Notice tone="error">{translateCode(error)}</Notice>}
        <div className={styles.actions}>
          <Button type="submit" inline busy={busy}>
            {t('savedSearches.save_this_search')}
          </Button>
          <Button type="button" inline variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
