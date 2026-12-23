import {
  type DisputeRequest,
  disputeSchema,
  MAX_TICKET_DESCRIPTION_LENGTH,
  SUPPORT_TICKET_REASONS,
  type SupportTicketReason,
} from '@bholtav/validation';
import { useState } from 'react';
import { Text } from 'react-native';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { SheetFrame } from '@/components/offers/sheet-frame';
import { SingleChoice } from '@/components/sell/choice-group';
import { TextField } from '@/components/text-field';
import { useI18n } from '@/lib/i18n/i18n-context';
import { issueKeysByField } from '@/lib/zod-issues';

/**
 * "Report a problem" for an order: a reason and a description, checked with the shared schema
 * before sending. `dispute` (Secure Pay, buyer) holds the money; `report_problem` (meet in person)
 * stops the automatic completion. Both open a support ticket.
 */
export function TicketSheet({
  kind,
  submitting,
  error,
  onSubmit,
  onClose,
}: {
  kind: 'dispute' | 'report_problem';
  submitting: boolean;
  /** Translated error of the last attempt. */
  error: string | null;
  onSubmit: (body: DisputeRequest) => void;
  onClose: () => void;
}) {
  const { t, translateCode } = useI18n();
  const [reason, setReason] = useState<SupportTicketReason | null>(null);
  const [description, setDescription] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const submit = () => {
    const parsed = disputeSchema.safeParse({ reason, description });
    if (!parsed.success) {
      setFieldErrors(issueKeysByField(parsed.error));
      return;
    }
    setFieldErrors({});
    onSubmit(parsed.data);
  };

  const fieldError = (field: string): string | undefined => {
    const key = fieldErrors[field];
    return key === undefined ? undefined : translateCode(key);
  };

  return (
    <SheetFrame title={t('order.dispute.title')} onClose={onClose} testID="ticket-sheet">
      <Text className="text-sm text-text-muted dark:text-text-muted-dark">
        {kind === 'dispute' ? t('order.dispute.intro') : t('order.report_problem.intro')}
      </Text>
      <SingleChoice
        label={t('order.dispute.reason_label')}
        layout="column"
        options={SUPPORT_TICKET_REASONS.map((value) => ({
          value,
          label: t(`order.ticket.reason.${value}`),
        }))}
        value={reason}
        disabled={submitting}
        error={fieldError('reason')}
        onChange={(next) => {
          setReason(next);
        }}
      />
      <TextField
        label={t('order.dispute.description_label')}
        placeholder={t('order.dispute.description_placeholder')}
        value={description}
        onChangeText={setDescription}
        multiline
        maxLength={MAX_TICKET_DESCRIPTION_LENGTH}
        editable={!submitting}
        error={fieldError('description')}
      />
      {error === null ? null : <Notice message={error} />}
      <Button label={t('order.dispute.submit')} loading={submitting} onPress={submit} />
    </SheetFrame>
  );
}
