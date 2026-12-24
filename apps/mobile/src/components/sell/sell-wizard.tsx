import type { CategoryDetail, CategorySummary, MyListing } from '@bholtav/api-client';
import {
  diffListingPatch,
  firstIncompleteSellStep,
  isSellStep,
  isSellStepComplete,
  SELL_STEPS,
  type SellStep,
  sellStepIndex,
  sellStepIssues,
  sellStepOfIssuePath,
  type SellWizardMedia,
  sellWizardMode,
} from '@bholtav/validation';
import { useQueryClient } from '@tanstack/react-query';
import { type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  type ScrollViewInstance,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { Notice, type NoticeTone } from '@/components/notice';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useMyProfile } from '@/lib/profile';
import { localized } from '@/lib/sell/format';
import { listedPhotoIds, wizardPhotos } from '@/lib/sell/photo-items';
import { listingKeys, publishListing, updateListing } from '@/lib/sell/queries';
import { useSellDevice } from '@/lib/sell/sell-device';
import { useAutoSave } from '@/lib/sell/use-auto-save';
import { usePhotoUploads } from '@/lib/sell/use-photo-uploads';
import { useVideoUpload, videoMediaOf } from '@/lib/sell/use-video-upload';
import {
  currentValues,
  type FieldIssue,
  issuesByPath,
  issuesFromFieldMap,
  pathKey,
  replaceFieldErrors,
  type SellEdits,
  splitValidPatch,
  wizardListing,
} from '@/lib/sell/wizard-state';
import { useServices } from '@/lib/services';
import { CategoryStep } from './category-step';
import { DetailsStep } from './details-step';
import { LocationStep } from './location-step';
import { PhotosStep } from './photos-step';
import { PreviewStep } from './preview-step';
import { PriceStep } from './price-step';
import { VideoStep } from './video-step';
import { SaveStatus, WizardProgress } from './wizard-header';

/** Lets the route save when the screen loses focus. */
export interface SellWizardHandle {
  flush: () => Promise<boolean>;
}

export interface SellWizardProps {
  listing: MyListing;
  /** The category with its fields; undefined while loading (or when there is no category). */
  category: CategoryDetail | undefined;
  categoryLoadFailed: boolean;
  onRetryCategory: () => void;
  /** The step in the URL (anything: checked here). */
  stepParam: string | undefined;
  onStepChange: (step: SellStep) => void;
  onExit: () => void;
  onPublished: (listing: MyListing) => void;
  onProfileRequired: () => void;
  ref?: Ref<SellWizardHandle>;
}

interface ShownNotice {
  tone: NoticeTone;
  message: string;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * The sell wizard for one listing (draft, rejected or published). Drafts save themselves as the
 * seller types; published listings are saved with "Save changes".
 */
export function SellWizard({
  listing,
  category,
  categoryLoadFailed,
  onRetryCategory,
  stepParam,
  onStepChange,
  onExit,
  onPublished,
  onProfileRequired,
  ref,
}: SellWizardProps) {
  const { t, translateCode, known, language } = useI18n();
  const { manager } = useServices();
  const queryClient = useQueryClient();
  const readError = useApiErrorReader();
  const device = useSellDevice();
  const profile = useMyProfile();
  const mode = sellWizardMode(listing.status) === 'draft' ? 'draft' : 'edit';
  const fields = category?.attributes;

  const [edits, setEdits] = useState<SellEdits>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [shownSteps, setShownSteps] = useState<ReadonlySet<SellStep>>(() => new Set());
  const [notice, setNotice] = useState<ShownNotice | null>(null);
  const [serverIssues, setServerIssues] = useState<readonly FieldIssue[]>([]);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [categoryBusy, setCategoryBusy] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [savingChanges, setSavingChanges] = useState(false);

  const listingRef = useRef(listing);
  const editsRef = useRef(edits);
  const fieldsRef = useRef(fields);
  useEffect(() => {
    listingRef.current = listing;
  }, [listing]);
  useEffect(() => {
    fieldsRef.current = fields;
  }, [fields]);

  const edit = useCallback((change: SellEdits) => {
    const next = { ...editsRef.current, ...change };
    editsRef.current = next;
    setEdits(next);
    setServerIssues((current) => (current.length === 0 ? current : []));
  }, []);

  const replaceEdits = (next: SellEdits) => {
    editsRef.current = next;
    setEdits(next);
  };

  // ── Media ────────────────────────────────────────────────────────────────
  const photos = usePhotoUploads({
    initial: listing.photos,
    current: listing.photos,
    upload: (photo, onProgress, signal) =>
      device.uploadPhoto(manager.client, photo, onProgress, signal),
  });
  const video = useVideoUpload({
    initial: listing.video,
    current: listing.video,
    upload: (file, clip, onProgress, signal) =>
      device.uploadVideo(manager.client, file, clip, onProgress, signal),
  });

  // Photos the server knows go into `photoIds`, in display order.
  const photoIds = listedPhotoIds(photos.items);
  const photoIdsKey = photoIds.join(',');
  useEffect(() => {
    const ids = photoIdsKey === '' ? [] : photoIdsKey.split(',');
    const saved = currentValues(listingRef.current, editsRef.current).photoIds;
    if (!sameIds(ids, saved)) edit({ photoIds: ids });
  }, [photoIdsKey, edit]);

  // A newly processed clip replaces the listing's video.
  const readyVideoId = video.state.kind === 'ready' ? video.state.media.id : null;
  useEffect(() => {
    if (readyVideoId === null) return;
    if (currentValues(listingRef.current, editsRef.current).videoId !== readyVideoId) {
      edit({ videoId: readyVideoId });
    }
  }, [readyVideoId, edit]);

  const values = currentValues(listing, edits);
  const videoMedia = videoMediaOf(video.state);
  const videoForChecks: SellWizardMedia | null =
    values.videoId === null
      ? null
      : {
          id: values.videoId,
          status:
            videoMedia?.id === values.videoId
              ? videoMedia.status
              : listing.video?.id === values.videoId
                ? listing.video.status
                : 'processing',
        };
  const checked = wizardListing(values, wizardPhotos(photos.items), videoForChecks);
  const allIssues = sellStepIssues('preview', checked, fields);

  // ── Saving ───────────────────────────────────────────────────────────────
  const saveNow = useCallback(async (): Promise<boolean> => {
    const saved = listingRef.current;
    const pending = editsRef.current;
    const patch = diffListingPatch(saved, pending);
    const { valid, issues } = splitValidPatch(
      patch,
      currentValues(saved, pending),
      fieldsRef.current,
    );
    setFieldErrors((current) => replaceFieldErrors(current, Object.keys(patch), issues));
    if (Object.keys(valid).length === 0) return false;
    try {
      const updated = await updateListing(manager.client, saved.id, valid);
      listingRef.current = updated;
      queryClient.setQueryData(listingKeys.detail(updated.id), updated);
      void queryClient.invalidateQueries({ queryKey: listingKeys.lists, refetchType: 'none' });
      return true;
    } catch (error) {
      const fieldMap = readError(error).info.fields;
      if (Object.keys(fieldMap).length > 0) {
        setFieldErrors((current) =>
          replaceFieldErrors(current, Object.keys(valid), issuesFromFieldMap(fieldMap)),
        );
      }
      throw error;
    }
  }, [manager.client, queryClient, readError]);

  const autoSave = useAutoSave({ value: edits, enabled: mode === 'draft', save: saveNow });
  const { flush } = autoSave;
  useImperativeHandle(ref, () => ({ flush }), [flush]);

  // Going to the background: save now (the app may be closed there).
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void flush();
    });
    return () => {
      subscription.remove();
    };
  }, [flush]);

  // ── Steps ────────────────────────────────────────────────────────────────
  const fieldsKnown = values.categoryId === null || category !== undefined || categoryLoadFailed;
  const firstIncomplete = firstIncompleteSellStep(checked, fields);
  const step: SellStep = isSellStep(stepParam) ? stepParam : firstIncomplete;
  const [maxVisited, setMaxVisited] = useState(() => sellStepIndex(step));
  const stepIndex = sellStepIndex(step);

  useEffect(() => {
    // Resuming: open the first step that still needs something.
    if (!isSellStep(stepParam) && fieldsKnown) onStepChange(firstIncomplete);
  }, [stepParam, fieldsKnown, firstIncomplete, onStepChange]);

  const scroll = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [step]);

  const reachable = (candidate: SellStep) =>
    mode === 'edit' ||
    sellStepIndex(candidate) <= Math.max(maxVisited, stepIndex, sellStepIndex(firstIncomplete));

  const goTo = (next: SellStep) => {
    void flush();
    setNotice(null);
    setMaxVisited((current) => Math.max(current, sellStepIndex(next)));
    onStepChange(next);
  };

  const goNext = () => {
    const next = SELL_STEPS[stepIndex + 1];
    if (next === undefined) return;
    if ((step === 'photos' && photos.busy) || (step === 'video' && video.busy)) {
      setNotice({ tone: 'error', message: t('sell.upload.busy') });
      return;
    }
    if (!isSellStepComplete(step, checked, fields)) {
      setShownSteps((current) => new Set([...current, step]));
      setNotice({ tone: 'error', message: t('sell.nav.step_incomplete') });
      return;
    }
    goTo(next);
  };

  const goBack = () => {
    const previous = SELL_STEPS[stepIndex - 1];
    if (previous !== undefined) goTo(previous);
  };

  /** Translated error of a field: a save problem, or a missing value once Next was pressed. */
  const errorFor = (path: string): string | undefined => {
    const saveError = fieldErrors[path];
    if (saveError !== undefined) return translateCode(saveError);
    const issue = allIssues.find((candidate) => pathKey(candidate.path) === path);
    if (issue === undefined) return undefined;
    const issueStep = sellStepOfIssuePath(issue.path);
    return issueStep !== null && shownSteps.has(issueStep)
      ? translateCode(issue.message)
      : undefined;
  };

  // ── Category ─────────────────────────────────────────────────────────────
  const applyCategory = async (chosen: CategorySummary) => {
    if (mode === 'edit') {
      edit({ categoryId: chosen.id, details: {} });
      goTo('details');
      return;
    }
    setCategoryError(null);
    setCategoryBusy(true);
    try {
      await flush();
      const updated = await updateListing(manager.client, listing.id, {
        categoryId: chosen.id,
        details: {},
      });
      listingRef.current = updated;
      queryClient.setQueryData(listingKeys.detail(updated.id), updated);
      const { categoryId: _category, details: _details, ...rest } = editsRef.current;
      replaceEdits(rest);
      setFieldErrors({});
      goTo('details');
    } catch (error) {
      setCategoryError(readError(error).message);
    } finally {
      setCategoryBusy(false);
    }
  };

  const chooseCategory = (chosen: CategorySummary) => {
    if (chosen.id === values.categoryId) {
      goTo('details');
      return;
    }
    if (Object.keys(values.details).length === 0) {
      void applyCategory(chosen);
      return;
    }
    Alert.alert(t('sell.category.change_confirm_title'), t('sell.category.change_confirm_body'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('sell.category.change_confirm'),
        style: 'destructive',
        onPress: () => {
          void applyCategory(chosen);
        },
      },
    ]);
  };

  // ── Publish / save changes / leave ───────────────────────────────────────
  const showAllSteps = () => {
    setShownSteps(new Set(SELL_STEPS));
  };

  const publish = async () => {
    setPublishError(null);
    if (!(await flush())) {
      setPublishError(t('sell.save.failed'));
      return;
    }
    setPublishing(true);
    try {
      const published = await publishListing(manager.client, listing.id);
      queryClient.setQueryData(listingKeys.detail(published.id), published);
      void queryClient.invalidateQueries({ queryKey: listingKeys.lists });
      onPublished(published);
    } catch (error) {
      const shown = readError(error);
      const issues = issuesFromFieldMap(shown.info.fields);
      if (issues.length > 0) {
        setServerIssues(issues);
        setFieldErrors((current) => ({ ...current, ...issuesByPath(issues) }));
        showAllSteps();
      } else if (shown.info.key === 'profile.not_found') {
        onProfileRequired();
      } else {
        setPublishError(shown.message);
      }
    } finally {
      setPublishing(false);
    }
  };

  const unsaved =
    Object.keys(diffListingPatch(listing, edits)).length > 0 || photos.busy || video.busy;

  const saveChanges = async () => {
    setNotice(null);
    if (photos.busy || video.busy) {
      setNotice({ tone: 'error', message: t('sell.upload.busy') });
      return;
    }
    if (allIssues.length > 0) {
      showAllSteps();
      setNotice({ tone: 'error', message: t('sell.nav.fix_errors') });
      return;
    }
    setSavingChanges(true);
    try {
      const sent = await saveNow();
      if (sent) {
        replaceEdits({});
        void queryClient.invalidateQueries({ queryKey: listingKeys.lists });
        setNotice({ tone: 'success', message: t('sell.edit.saved') });
      } else if (Object.keys(diffListingPatch(listingRef.current, editsRef.current)).length > 0) {
        setNotice({ tone: 'error', message: t('sell.nav.fix_errors') });
      }
    } catch (error) {
      const shown = readError(error);
      if (Object.keys(shown.info.fields).length > 0) {
        showAllSteps();
        setNotice({ tone: 'error', message: t('sell.nav.fix_errors') });
      } else {
        setNotice({ tone: 'error', message: shown.message });
      }
    } finally {
      setSavingChanges(false);
    }
  };

  const discard = () => {
    replaceEdits({});
    photos.reset(listing.photos);
    video.reset(listing.video);
    setFieldErrors({});
    setNotice(null);
  };

  const confirmLeave = () => {
    Alert.alert(t('sell.leave.title'), t('sell.leave.body'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('sell.leave.confirm'), style: 'destructive', onPress: onExit },
    ]);
  };

  const exit = async () => {
    if (mode === 'draft') {
      const saved = await flush();
      if (saved && !photos.busy && !video.busy) onExit();
      else confirmLeave();
      return;
    }
    if (unsaved) confirmLeave();
    else onExit();
  };

  // ── Render ───────────────────────────────────────────────────────────────
  const categoryName = category === undefined ? null : localized(category.name, language);
  const fieldsPending = values.categoryId !== null && category === undefined;
  // No edits while the listing is being published or saved.
  const readOnly = publishing || savingChanges;

  const fieldsUnavailable = (
    <View className="gap-3">
      {categoryLoadFailed ? (
        <>
          <Notice message={t('sell.details.fields_load_failed')} />
          <Button label={t('common.retry')} variant="secondary" onPress={onRetryCategory} />
        </>
      ) : (
        <ActivityIndicator accessibilityLabel={t('common.loading')} />
      )}
    </View>
  );

  const previewIssues = [
    ...allIssues,
    ...serverIssues.filter(
      (issue) =>
        !allIssues.some(
          (local) => pathKey(local.path) === pathKey(issue.path) && local.message === issue.message,
        ),
    ),
  ];

  let content;
  switch (step) {
    case 'category':
      content = (
        <CategoryStep
          selectedId={values.categoryId}
          onChoose={chooseCategory}
          busy={categoryBusy}
          error={categoryError}
        />
      );
      break;
    case 'details':
      content = fieldsPending ? (
        fieldsUnavailable
      ) : (
        <DetailsStep
          values={values}
          fields={fields ?? []}
          categoryName={categoryName}
          onEdit={edit}
          errorFor={errorFor}
          onChangeCategory={() => {
            goTo('category');
          }}
          readOnly={readOnly}
        />
      );
      break;
    case 'photos':
      content = <PhotosStep uploads={photos} error={errorFor('photoIds')} readOnly={readOnly} />;
      break;
    case 'video':
      content = <VideoStep video={video} error={errorFor('videoId')} readOnly={readOnly} />;
      break;
    case 'price':
      content = <PriceStep values={values} onEdit={edit} errorFor={errorFor} readOnly={readOnly} />;
      break;
    case 'location':
      content = (
        <LocationStep
          values={values}
          onEdit={edit}
          errorFor={errorFor}
          startAt={profile.data?.defaultLocation ?? null}
          readOnly={readOnly}
        />
      );
      break;
    case 'preview':
      content = (
        <PreviewStep
          values={values}
          fields={fields ?? []}
          categoryName={categoryName}
          photos={photos.items}
          video={videoMedia ?? listing.video}
          issues={previewIssues}
          onFix={goTo}
          {...(mode === 'draft'
            ? {
                publish: {
                  label:
                    listing.status === 'rejected'
                      ? t('sell.publish.again')
                      : t('sell.publish.button'),
                  onPress: () => {
                    void publish();
                  },
                  loading: publishing,
                  error: publishError,
                },
              }
            : {})}
        />
      );
      break;
  }

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      className="flex-1 bg-background dark:bg-background-dark"
    >
      <View className="gap-2 border-b border-border px-4 pb-3 pt-2 dark:border-border-dark">
        <View className="flex-row items-center justify-between gap-2">
          <View>
            <Button
              label={mode === 'draft' ? t('sell.nav.exit') : t('common.back')}
              variant="ghost"
              onPress={() => {
                void exit();
              }}
            />
          </View>
          {mode === 'draft' ? (
            <SaveStatus status={autoSave.status} onRetry={autoSave.retry} />
          ) : unsaved ? (
            <Notice tone="info" message={t('sell.edit.unsaved')} />
          ) : null}
        </View>
        <WizardProgress step={step} reachable={reachable} onOpen={goTo} />
      </View>

      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          ref={scroll}
          contentContainerClassName="grow gap-4 px-4 py-6"
          keyboardShouldPersistTaps="handled"
        >
          {listing.status === 'rejected' ? (
            <Notice
              message={[
                t('sell.rejected.title'),
                t('sell.rejected.body'),
                listing.rejectionReason === null ? null : translateCode(listing.rejectionReason),
                // What to change (moderation reasons, Step 19).
                listing.rejectionReason !== null && known(`${listing.rejectionReason}.fix`)
                  ? translateCode(`${listing.rejectionReason}.fix`)
                  : null,
              ]
                .filter((line) => line !== null)
                .join('\n')}
            />
          ) : null}
          {content}
          {notice === null ? null : <Notice tone={notice.tone} message={notice.message} />}
        </ScrollView>
      </KeyboardAvoidingView>

      <View className="gap-2 border-t border-border px-4 py-3 dark:border-border-dark">
        {mode === 'edit' ? (
          <View className="gap-2">
            <Button
              label={t('sell.edit.save_changes')}
              loading={savingChanges}
              disabled={!unsaved}
              onPress={() => {
                void saveChanges();
              }}
            />
            {unsaved ? (
              <Button label={t('sell.edit.discard')} variant="ghost" onPress={discard} />
            ) : null}
          </View>
        ) : null}
        <View className="flex-row gap-2">
          {stepIndex > 0 ? (
            <View className="flex-1">
              <Button label={t('sell.nav.back')} variant="secondary" onPress={goBack} />
            </View>
          ) : null}
          {step === 'preview' ? null : (
            <View className="flex-1">
              <Button
                label={t('sell.nav.next')}
                variant={mode === 'edit' ? 'secondary' : 'primary'}
                onPress={goNext}
              />
            </View>
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}
