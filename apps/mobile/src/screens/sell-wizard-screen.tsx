import type { CategorySummary, MyListing } from '@bholtav/api-client';
import { type SellStep, sellWizardMode } from '@bholtav/validation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Ref } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { CenteredMessage } from '@/components/centered-message';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { CategoryStep } from '@/components/sell/category-step';
import { SellWizard, type SellWizardHandle } from '@/components/sell/sell-wizard';
import { WizardProgress } from '@/components/sell/wizard-header';
import { ApiRequestError, useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { createListing, listingKeys, useCategoryDetail, useMyListing } from '@/lib/sell/queries';
import { useServices } from '@/lib/services';

export interface SellWizardScreenProps {
  listingId: string;
  /** The `step` route parameter. */
  step: string | undefined;
  onStepChange: (step: SellStep) => void;
  onExit: () => void;
  onPublished: (listing: MyListing) => void;
  onProfileRequired: () => void;
  ref?: Ref<SellWizardHandle>;
}

const READONLY_MESSAGE = {
  reserved: 'sell.readonly.reserved',
  sold: 'sell.readonly.sold',
  removed: 'sell.readonly.removed',
  archived: 'sell.readonly.removed',
} as const;

/** Opens one of the seller's listings in the wizard (or explains why it cannot be edited). */
export function SellWizardScreen({
  listingId,
  step,
  onStepChange,
  onExit,
  onPublished,
  onProfileRequired,
  ref,
}: SellWizardScreenProps) {
  const { t } = useI18n();
  const readError = useApiErrorReader();
  const listing = useMyListing(listingId);
  const category = useCategoryDetail(listing.data?.categoryId ?? null);

  if (listing.isPending) return <CenteredMessage message={t('common.loading')} loading />;
  if (listing.isError) {
    const notFound = listing.error instanceof ApiRequestError && listing.error.status === 404;
    return (
      <CenteredMessage
        message={notFound ? readError(listing.error).message : t('sell.load_failed')}
        actionLabel={notFound ? t('common.back') : t('common.retry')}
        onAction={() => {
          if (notFound) onExit();
          else void listing.refetch();
        }}
      />
    );
  }

  const { status } = listing.data;
  if (sellWizardMode(status) === 'readonly') {
    const key =
      status === 'reserved' || status === 'sold' || status === 'removed' || status === 'archived'
        ? READONLY_MESSAGE[status]
        : 'sell.readonly.removed';
    return (
      <Screen>
        <Heading title={t('sell.readonly.title')} />
        <Notice tone="info" message={t(key)} />
        <Button label={t('common.back')} variant="secondary" onPress={onExit} />
      </Screen>
    );
  }

  return (
    <SellWizard
      ref={ref}
      listing={listing.data}
      category={category.data}
      categoryLoadFailed={category.isError}
      onRetryCategory={() => {
        void category.refetch();
      }}
      stepParam={step}
      onStepChange={onStepChange}
      onExit={onExit}
      onPublished={onPublished}
      onProfileRequired={onProfileRequired}
    />
  );
}

/**
 * Starting a listing: choose the category. The draft is created then (POST /v1/listings), and the
 * wizard continues with it.
 */
export function SellNewScreen({
  onCreated,
  onExit,
  onProfileRequired,
}: {
  onCreated: (listing: MyListing) => void;
  onExit: () => void;
  onProfileRequired: () => void;
}) {
  const { t } = useI18n();
  const { manager } = useServices();
  const queryClient = useQueryClient();
  const readError = useApiErrorReader();
  const create = useMutation({
    mutationFn: (category: CategorySummary) =>
      createListing(manager.client, { categoryId: category.id }),
    onSuccess: (listing) => {
      queryClient.setQueryData(listingKeys.detail(listing.id), listing);
      void queryClient.invalidateQueries({ queryKey: listingKeys.lists });
      onCreated(listing);
    },
    onError: (error) => {
      if (readError(error).info.key === 'profile.not_found') onProfileRequired();
    },
  });

  const error =
    create.error === null || readError(create.error).info.key === 'profile.not_found'
      ? null
      : readError(create.error).message;

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      className="flex-1 bg-background dark:bg-background-dark"
    >
      <View className="gap-2 border-b border-border px-4 pb-3 pt-2 dark:border-border-dark">
        <View className="flex-row">
          <Button label={t('common.back')} variant="ghost" onPress={onExit} />
        </View>
        <WizardProgress
          step="category"
          reachable={(candidate) => candidate === 'category'}
          onOpen={() => undefined}
        />
      </View>
      <ScrollView contentContainerClassName="grow gap-4 px-4 py-6">
        <CategoryStep
          selectedId={create.variables?.id ?? null}
          onChoose={(category) => {
            create.mutate(category);
          }}
          busy={create.isPending}
          error={error}
        />
      </ScrollView>
    </SafeAreaView>
  );
}
