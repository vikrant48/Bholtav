import { Button } from '@/components/button';
import { CenteredMessage } from '@/components/centered-message';
import { Heading } from '@/components/heading';
import { ProfileForm } from '@/components/profile-form';
import { Screen } from '@/components/screen';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useMyProfile } from '@/lib/profile';
import { emptyProfileValues, profileToValues } from '@/lib/profile-form';

/** Edit the profile, pre-filled from GET /v1/me/profile. */
export function ProfileEditScreen({ onDone }: { onDone: () => void }) {
  const { t, language } = useI18n();
  const readError = useApiErrorReader();
  const profile = useMyProfile();

  if (profile.isPending) return <CenteredMessage message={t('common.loading')} loading />;
  if (profile.isError) {
    return (
      <CenteredMessage
        message={readError(profile.error).message}
        actionLabel={t('common.retry')}
        onAction={() => {
          void profile.refetch();
        }}
      />
    );
  }

  return (
    <Screen>
      <Heading title={t('profile.edit.title')} />
      <ProfileForm
        initialValues={
          profile.data === null ? emptyProfileValues(language) : profileToValues(profile.data)
        }
        submitLabel={t('common.save')}
        onSaved={onDone}
      />
      <Button label={t('common.cancel')} variant="ghost" onPress={onDone} />
    </Screen>
  );
}
