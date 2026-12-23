'use client';

import {
  disputeSchema,
  MAX_TICKET_DESCRIPTION_LENGTH,
  SUPPORT_TICKET_REASONS,
  type DisputeRequest,
  type SupportTicketReason,
} from '@bholtav/validation';
import { useId, useState } from 'react';
import { Button } from '@/components/Button';
import { Dialog } from '@/components/Dialog';
import { TextArea } from '@/components/TextArea';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { fieldErrors } from '@/lib/validation';
import styles from './Orders.module.css';

export interface TicketDialogProps {
  /** `dispute`: Secure Pay (money stays held); `report_problem`: meet in person. */
  kind: 'dispute' | 'report_problem';
  busy: boolean;
  /** A code from the server to show. */
  error: string | null;
  onSubmit: (body: DisputeRequest) => void;
  onClose: () => void;
}

/** "Report a problem": a reason and a description (10–2000 characters), sent to support. */
export function TicketDialog({ kind, busy, error, onSubmit, onClose }: TicketDialogProps) {
  const { t, translateCode } = useI18n();
  const reasonId = useId();
  const [reason, setReason] = useState<SupportTicketReason>('not_received');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = () => {
    const parsed = disputeSchema.safeParse({ reason, description });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    onSubmit(parsed.data);
  };

  return (
    <Dialog
      title={t('order.dispute.title')}
      closeLabel={t('common.close')}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <div className={styles.footer}>
          <Button inline variant="secondary" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button inline busy={busy} onClick={submit}>
            {t('order.dispute.submit')}
          </Button>
        </div>
      }
    >
      <div className={styles.form}>
        <p className={styles.muted}>
          {kind === 'dispute' ? t('order.dispute.intro') : t('order.report_problem.intro')}
        </p>
        <label htmlFor={reasonId} className={styles.methodTitle}>
          {t('order.dispute.reason_label')}
        </label>
        <select
          id={reasonId}
          className={styles.select}
          value={reason}
          disabled={busy}
          onChange={(event) => {
            const next = SUPPORT_TICKET_REASONS.find((item) => item === event.target.value);
            if (next !== undefined) setReason(next);
          }}
        >
          {SUPPORT_TICKET_REASONS.map((item) => (
            <option key={item} value={item}>
              {t(`order.ticket.reason.${item}`)}
            </option>
          ))}
        </select>
        <TextArea
          label={t('order.dispute.description_label')}
          placeholder={t('order.dispute.description_placeholder')}
          value={description}
          maxLength={MAX_TICKET_DESCRIPTION_LENGTH}
          rows={5}
          disabled={busy}
          counter={t('chat.composer.counter', {
            count: description.length,
            max: MAX_TICKET_DESCRIPTION_LENGTH,
          })}
          error={errors.description === undefined ? null : translateCode(errors.description)}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
        />
        {error === null ? null : (
          <p className={styles.error} role="alert">
            {translateCode(error)}
          </p>
        )}
      </div>
    </Dialog>
  );
}
