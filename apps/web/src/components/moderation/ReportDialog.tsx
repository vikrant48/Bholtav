'use client';

import {
  MAX_REPORT_DESCRIPTION_LENGTH,
  ReportErrorCode,
  type ReportReason,
} from '@bholtav/validation';
import { useId, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import { Dialog } from '@/components/Dialog';
import { Notice } from '@/components/Notice';
import { TextArea } from '@/components/TextArea';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import {
  reportReasonsFor,
  sendReport,
  validateReportForm,
  type ReportTarget,
} from '@/lib/moderation/moderation-api';
import styles from './Moderation.module.css';

export interface ReportDialogProps {
  target: ReportTarget;
  onClose: () => void;
}

type Phase =
  | { status: 'form' }
  | { status: 'sending' }
  /** Sent, or the caller had already reported this (409): both end with a thank-you. */
  | { status: 'done'; alreadyReported: boolean };

/**
 * The report sheet for a listing or a user: a reason (radio group: arrow keys work) and optional
 * details, checked with the shared schema, then a thank-you. Reporting the same target again
 * while the first report is open (409 `report.already_reported`) is shown as an info, not an error.
 */
export function ReportDialog({ target, onClose }: ReportDialogProps) {
  const { t, translateCode } = useI18n();
  const { client } = useAuth();
  const name = useId();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [description, setDescription] = useState('');
  const [invalid, setInvalid] = useState<{ field: string; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ status: 'form' });
  const busy = phase.status === 'sending';

  const submit = async (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (busy) return;
    const checked = validateReportForm(target, reason, description);
    if (!checked.ok) {
      setInvalid({ field: checked.field, key: checked.key });
      return;
    }
    setInvalid(null);
    setError(null);
    setPhase({ status: 'sending' });
    const result = await sendReport(client, checked.body);
    if (result.ok) {
      setPhase({ status: 'done', alreadyReported: false });
      return;
    }
    if (result.key === ReportErrorCode.AlreadyReported) {
      setPhase({ status: 'done', alreadyReported: true });
      return;
    }
    setError(result.key);
    setPhase({ status: 'form' });
  };

  if (phase.status === 'done') {
    return (
      <Dialog
        title={t('report.thanks.title')}
        closeLabel={t('common.close')}
        onClose={onClose}
        footer={
          <div className={styles.footer}>
            <Button inline onClick={onClose}>
              {t('report.done')}
            </Button>
          </div>
        }
      >
        <p role="status">
          {phase.alreadyReported ? t('report.already_reported') : t('report.thanks.body')}
        </p>
      </Dialog>
    );
  }

  const reasons = reportReasonsFor(target.type);
  return (
    <Dialog
      title={target.type === 'listing' ? t('report.title.listing') : t('report.title.user')}
      closeLabel={t('common.close')}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <div className={styles.footer}>
          <Button inline variant="secondary" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            inline
            busy={busy}
            onClick={() => {
              void submit();
            }}
          >
            {busy ? t('report.sending') : t('report.submit')}
          </Button>
        </div>
      }
    >
      <form
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <p className={styles.muted}>{t('report.intro')}</p>
        <fieldset
          className={styles.reasons}
          aria-describedby={invalid?.field === 'reason' ? `${name}-error` : undefined}
        >
          <legend>{t('report.reason_label')}</legend>
          {reasons.map((item) => (
            <label key={item} className={styles.reason}>
              <input
                type="radio"
                name={name}
                value={item}
                checked={reason === item}
                disabled={busy}
                onChange={() => {
                  setReason(item);
                  if (invalid?.field === 'reason') setInvalid(null);
                }}
              />
              <span>{t(`report.reason.${item}`)}</span>
            </label>
          ))}
        </fieldset>
        {invalid !== null && invalid.field !== 'description' ? (
          <p id={`${name}-error`} className={styles.error} role="alert">
            {translateCode(invalid.key)}
          </p>
        ) : null}
        <TextArea
          label={t('report.details_label')}
          placeholder={t('report.details_placeholder')}
          hint={t('report.details_hint')}
          value={description}
          maxLength={MAX_REPORT_DESCRIPTION_LENGTH}
          rows={4}
          disabled={busy}
          counter={t('chat.composer.counter', {
            count: description.length,
            max: MAX_REPORT_DESCRIPTION_LENGTH,
          })}
          error={invalid?.field === 'description' ? translateCode(invalid.key) : null}
          onChange={(event) => {
            setDescription(event.target.value);
            if (invalid?.field === 'description') setInvalid(null);
          }}
        />
        {error === null ? null : <Notice tone="error">{translateCode(error)}</Notice>}
      </form>
    </Dialog>
  );
}
