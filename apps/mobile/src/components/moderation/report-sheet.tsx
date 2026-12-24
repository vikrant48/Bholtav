import {
  createReportSchema,
  LISTING_REPORT_REASONS,
  MAX_REPORT_DESCRIPTION_LENGTH,
  ReportErrorCode,
  type ReportReason,
  USER_REPORT_REASONS,
} from '@bholtav/validation';
import { useState } from 'react';
import { Text } from 'react-native';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { SheetFrame } from '@/components/offers/sheet-frame';
import { SingleChoice } from '@/components/sell/choice-group';
import { TextField } from '@/components/text-field';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useCreateReport } from '@/lib/moderation/queries';

/** What is reported: a listing or a user. */
export type ReportTarget =
  { targetType: 'listing'; listingId: string } | { targetType: 'user'; userId: string };

/**
 * The report form (Step 19): a reason that fits the target and optional details (only moderators
 * read them, so contact details are allowed), checked with the shared schema, then a thank-you.
 * A second report on the same listing or user ("already reported") is shown as a friendly note,
 * not an error. Rendered only while open.
 */
export function ReportSheet({ target, onClose }: { target: ReportTarget; onClose: () => void }) {
  const { t, translateCode } = useI18n();
  const readError = useApiErrorReader();
  const report = useCreateReport();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [description, setDescription] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [done, setDone] = useState<'sent' | 'already' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reasons: readonly ReportReason[] =
    target.targetType === 'listing' ? LISTING_REPORT_REASONS : USER_REPORT_REASONS;
  const parsed =
    reason === null
      ? null
      : createReportSchema.safeParse({
          ...target,
          reason,
          ...(description.trim() === '' ? {} : { description }),
        });
  const descriptionIssue =
    parsed === null || parsed.success
      ? undefined
      : parsed.error.issues.find((issue) => issue.path[0] === 'description')?.message;
  const reasonError =
    submitted && reason === null
      ? t('report.reason_required')
      : parsed !== null && !parsed.success && descriptionIssue === undefined
        ? translateCode(parsed.error.issues[0]?.message ?? 'validation.invalid')
        : undefined;

  const submit = () => {
    setSubmitted(true);
    if (parsed?.success !== true || report.isPending) return;
    setError(null);
    report.mutate(parsed.data, {
      onSuccess: () => {
        setDone('sent');
      },
      onError: (failure) => {
        const shown = readError(failure);
        if (shown.info.key === ReportErrorCode.AlreadyReported) setDone('already');
        else setError(shown.message);
      },
    });
  };

  if (done !== null) {
    return (
      <SheetFrame title={t('report.thanks.title')} onClose={onClose} testID="report-sheet">
        {done === 'sent' ? (
          <Text className="text-base text-text dark:text-text-dark">{t('report.thanks.body')}</Text>
        ) : (
          <Notice tone="info" message={translateCode(ReportErrorCode.AlreadyReported)} />
        )}
        <Button label={t('report.done')} onPress={onClose} testID="report-done" />
      </SheetFrame>
    );
  }

  return (
    <SheetFrame
      title={target.targetType === 'listing' ? t('report.title.listing') : t('report.title.user')}
      onClose={onClose}
      testID="report-sheet"
    >
      <Text className="text-base text-text dark:text-text-dark">{t('report.intro')}</Text>
      {error === null ? null : <Notice message={error} />}
      <SingleChoice<ReportReason>
        label={t('report.reason_label')}
        layout="column"
        options={reasons.map((value) => ({ value, label: t(`report.reason.${value}`) }))}
        value={reason}
        onChange={setReason}
        error={reasonError}
        disabled={report.isPending}
      />
      <TextField
        label={t('report.details_label')}
        placeholder={t('report.details_placeholder')}
        hint={t('report.details_hint')}
        value={description}
        onChangeText={setDescription}
        multiline
        maxLength={MAX_REPORT_DESCRIPTION_LENGTH}
        editable={!report.isPending}
        error={descriptionIssue === undefined ? undefined : translateCode(descriptionIssue)}
        testID="report-details"
      />
      <Button
        label={report.isPending ? t('report.sending') : t('report.submit')}
        loading={report.isPending}
        disabled={report.isPending}
        onPress={submit}
        testID="report-submit"
      />
      <Button label={t('common.cancel')} variant="ghost" onPress={onClose} />
    </SheetFrame>
  );
}
