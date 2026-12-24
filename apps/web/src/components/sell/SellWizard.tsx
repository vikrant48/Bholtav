'use client';

import { listingsPublish, myListingsGet, type MyListing } from '@bholtav/api-client';
import {
  firstIncompleteSellStep,
  isSellStepComplete,
  SELL_PHOTO_LIMITS,
  SELL_STEPS,
  sellStepIndex,
  sellStepIssues,
  sellStepOfIssuePath,
  sellWizardMode,
  validationErrorResponseSchema,
  type SellDraftValues,
  type SellStep,
  type ValidationIssue,
} from '@bholtav/validation';
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from 'react';
import { z } from 'zod';
import { Button, LinkButton } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Notice } from '@/components/Notice';
import { apiError } from '@/lib/api-error';
import { PROFILE_SETUP_PATH, withNext } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { moderationReasonText } from '@/lib/moderation/listing-moderation';
import { DraftSaver } from '@/lib/sell/draft-saver';
import { categoryLabel, findCategory } from '@/lib/sell/format';
import { myListingsHref } from '@/lib/sell/my-listings';
import { errorCode, saveListing } from '@/lib/sell/save-listing';
import { UploadList } from '@/lib/sell/upload-list';
import { photoUploader, videoUploader, type VideoMeta } from '@/lib/sell/uploaders';
import { useCategoryFields, useCategoryTree } from '@/lib/sell/use-categories';
import {
  issuesToFields,
  mediaKey,
  mediaMap,
  stepsOfFieldPaths,
  stepsWithIssues,
  validateListingPatch,
  wizardListing,
} from '@/lib/sell/wizard-listing';
import { CategoryStep } from './CategoryStep';
import { DetailsStep } from './DetailsStep';
import type { LocationMapProps } from './LocationMap';
import { LocationStep } from './LocationStep';
import { PhotosStep } from './PhotosStep';
import { PreviewStep } from './PreviewStep';
import { PriceStep } from './PriceStep';
import { SaveIndicator } from './SaveIndicator';
import styles from './Sell.module.css';
import { VideoStep } from './VideoStep';
import { WizardProgress } from './WizardProgress';

/** Heading and subtitle of each step. */
const STEP_TEXT: Readonly<Record<SellStep, { title: AppMessageKey; subtitle: AppMessageKey }>> = {
  category: { title: 'sell.category.title', subtitle: 'sell.category.subtitle' },
  details: { title: 'sell.details.title', subtitle: 'sell.details.subtitle' },
  photos: { title: 'sell.photos.title', subtitle: 'sell.photos.subtitle' },
  video: { title: 'sell.video.title', subtitle: 'sell.video.subtitle' },
  price: { title: 'sell.price.title', subtitle: 'sell.price.subtitle' },
  location: { title: 'sell.location.title', subtitle: 'sell.location.subtitle' },
  preview: { title: 'sell.preview.title', subtitle: 'sell.preview.subtitle' },
};

const PROFILE_NOT_FOUND = 'profile.not_found';

export interface SellWizardProps {
  listingId: string;
  /** The step in the URL; null opens the step to resume at. */
  step: SellStep | null;
  /** Geolocation API (tests). */
  geolocation?: Geolocation;
  /** The location map (tests pass a light stand-in). */
  mapComponent?: ComponentType<LocationMapProps>;
  /** Reads a picked video's length (tests). */
  readVideoDuration?: (file: Blob) => Promise<number | null>;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | { status: 'ready'; listing: MyListing };

/**
 * The sell wizard for one listing (brief §2 sell flow): loads the listing, then shows its step.
 * Rendered by the `/sell/[id]` layout, so its state (auto-save, uploads) survives step changes.
 */
export function SellWizard({ listingId, step, ...options }: SellWizardProps) {
  const { t, translateCode } = useI18n();
  const { client } = useAuth();
  const validId = z.uuid().safeParse(listingId).success;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!validId) return;
    let active = true;
    myListingsGet({ client, path: { id: listingId } }).then(
      ({ data, error }) => {
        if (!active) return;
        setState(
          data === undefined
            ? { status: 'error', key: apiError(error).key }
            : { status: 'ready', listing: data },
        );
      },
      (thrown: unknown) => {
        if (active) setState({ status: 'error', key: apiError(thrown).key });
      },
    );
    return () => {
      active = false;
    };
  }, [client, listingId, validId, attempt]);

  if (!validId || state.status === 'error') {
    return (
      <div className={styles.page}>
        <h1 className={styles.pageTitle}>{t('sell.title')}</h1>
        <Notice tone="error">
          {translateCode(validId && state.status === 'error' ? state.key : 'listing.not_found')}
        </Notice>
        {validId ? (
          <Button
            variant="secondary"
            onClick={() => {
              setState({ status: 'loading' });
              setAttempt((value) => value + 1);
            }}
          >
            {t('common.retry')}
          </Button>
        ) : null}
        <LinkButton href={myListingsHref()} variant="ghost">
          {t('myListings.title')}
        </LinkButton>
      </div>
    );
  }
  if (state.status === 'loading') {
    return (
      <div className={styles.page}>
        <h1 className={styles.pageTitle}>{t('sell.title')}</h1>
        <p role="status">{t('common.loading')}</p>
      </div>
    );
  }
  return <WizardBody key={state.listing.id} listing={state.listing} step={step} {...options} />;
}

interface WizardBodyProps extends Omit<SellWizardProps, 'listingId'> {
  listing: MyListing;
}

type PageNotice = { key: string; tone: 'info' | 'success' | 'error' } | null;

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => mediaKey(id) === mediaKey(b[index] ?? ''));
}

function WizardBody({
  listing,
  step,
  geolocation,
  mapComponent,
  readVideoDuration,
}: WizardBodyProps) {
  const router = useRouter();
  const { t, translateCode, language } = useI18n();
  const { client, profile, refreshUser } = useAuth();
  const mode = sellWizardMode(listing.status);
  const readOnly = mode === 'readonly';
  const id = listing.id;

  const [saver] = useState(
    () =>
      new DraftSaver<MyListing>({
        initial: listing,
        autoSave: mode === 'draft',
        save: (patch) => saveListing(client, id, patch),
        validate: (patch, values) => validateListingPatch(patch, values, null),
      }),
  );
  const [photos] = useState(
    () =>
      new UploadList<null>({
        upload: photoUploader(client),
        initial: listing.photos.map((media) => ({
          media,
          previewUrl: media.image?.variants.thumb.url ?? null,
          meta: null,
        })),
      }),
  );
  const [video] = useState(
    () =>
      new UploadList<VideoMeta>({
        upload: videoUploader(client),
        concurrency: 1,
        initial:
          listing.video === null
            ? []
            : [{ media: listing.video, previewUrl: null, meta: { clip: null } }],
      }),
  );
  const snapshot = useSyncExternalStore(saver.subscribe, saver.getSnapshot, saver.getSnapshot);
  const photoItems = useSyncExternalStore(photos.subscribe, photos.getSnapshot, photos.getSnapshot);
  const videoItems = useSyncExternalStore(video.subscribe, video.getSnapshot, video.getSnapshot);
  const values = snapshot.values;

  const tree = useCategoryTree(client);
  const category = useCategoryFields(client, values.categoryId);
  const fields = category.fields;
  // Once the category's fields are known, drafts are checked against them too.
  useEffect(() => {
    saver.setValidator((patch, checked) => validateListingPatch(patch, checked, fields));
  }, [saver, fields]);

  // Uploaded photos and the video go into the listing as soon as they are processed.
  useEffect(
    () =>
      photos.subscribe(() => {
        const ids = photos.mediaIds();
        if (!sameIds(ids, saver.values.photoIds)) saver.edit({ photoIds: ids });
      }),
    [photos, saver],
  );
  useEffect(
    () =>
      video.subscribe(() => {
        const next = video.mediaIds()[0] ?? null;
        const current = saver.values.videoId;
        const same =
          next === null || current === null
            ? next === current
            : mediaKey(next) === mediaKey(current);
        if (!same) saver.edit({ videoId: next });
      }),
    [video, saver],
  );

  // Leaving the wizard: save what is left (drafts) and stop the uploads.
  useEffect(
    () => () => {
      if (mode === 'draft') void saver.flush();
      photos.dispose();
      video.dispose();
    },
    [mode, saver, photos, video],
  );

  // Closing or reloading the tab: save now and ask the browser to confirm while work is pending.
  useEffect(() => {
    const pending = () => saver.hasUnsavedChanges || photos.busy || video.busy;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!pending()) return;
      if (mode === 'draft') void saver.flush();
      event.preventDefault();
    };
    const onHidden = () => {
      if (document.visibilityState === 'hidden' && mode === 'draft') void saver.flush();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [mode, saver, photos, video]);

  const media = useMemo(
    () =>
      mediaMap(
        snapshot.saved.photos,
        [snapshot.saved.video],
        photoItems.map((item) => item.media),
        videoItems.map((item) => item.media),
      ),
    [snapshot.saved, photoItems, videoItems],
  );
  const previews = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of photoItems) {
      if (item.media !== null && item.previewUrl !== null) {
        map.set(mediaKey(item.media.id), item.previewUrl);
      }
    }
    return map;
  }, [photoItems]);
  const checkedListing = wizardListing(values, media);
  const fieldsForChecks = fields ?? undefined;
  const firstIncomplete = firstIncompleteSellStep(checkedListing, fieldsForChecks);

  // Where `/sell/[id]` (no step) resumes: the first incomplete step of a draft (once the
  // category's fields are known), the details of a published listing.
  const waitingForFields = values.categoryId !== null && fields === null && !category.error;
  const resumeStep: SellStep | null =
    mode === 'edit'
      ? 'details'
      : mode === 'readonly'
        ? 'preview'
        : waitingForFields
          ? null
          : firstIncomplete;
  useEffect(() => {
    if (step === null && resumeStep !== null) router.replace(`/sell/${id}/${resumeStep}`);
  }, [step, resumeStep, router, id]);

  // The furthest step opened so far (the seller may jump back to any of them).
  const stepIndex = step === null ? 0 : sellStepIndex(step);
  const [visited, setVisited] = useState(stepIndex);
  if (stepIndex > visited) setVisited(stepIndex);
  const reached = Math.max(visited, sellStepIndex(firstIncomplete));
  const canOpen = (target: SellStep) => mode !== 'draft' || sellStepIndex(target) <= reached;

  const [checkedSteps, setCheckedSteps] = useState<ReadonlySet<SellStep>>(new Set());
  const [notice, setNotice] = useState<PageNotice>(null);
  const [publishIssues, setPublishIssues] = useState<readonly ValidationIssue[]>([]);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishRetryAt, setPublishRetryAt] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingCategory, setPendingCategory] = useState<string | null>(null);

  // Move focus to the new step's heading (not on the first render).
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    headingRef.current?.focus();
  }, [step]);

  const onEdit = (changes: Partial<SellDraftValues>) => {
    saver.edit(changes);
    setNotice(null);
    setPublishError(null);
    setPublishIssues((current) => (current.length === 0 ? current : []));
  };

  const goTo = (target: SellStep) => {
    if (mode === 'draft') void saver.flush();
    setNotice(null);
    router.push(`/sell/${id}/${target}`);
  };

  /** Whether the seller may leave `current` with Next (uploads may still be running). */
  const stepReady = (current: SellStep): boolean => {
    if (current === 'photos') {
      const usable = photoItems.filter((item) => item.status !== 'failed');
      return usable.length >= SELL_PHOTO_LIMITS.min && usable.length === photoItems.length;
    }
    if (current === 'video') {
      const item = videoItems[0];
      return item !== undefined && item.status !== 'failed';
    }
    return isSellStepComplete(current, checkedListing, fieldsForChecks);
  };

  const onNext = () => {
    if (step === null) return;
    const next = SELL_STEPS[sellStepIndex(step) + 1];
    if (next === undefined) return;
    if (mode === 'draft' && !stepReady(step)) {
      setCheckedSteps((current) => new Set([...current, step]));
      setNotice({ key: 'sell.nav.step_incomplete', tone: 'error' });
      return;
    }
    goTo(next);
  };

  const onBack = () => {
    if (step === null) return;
    const previous = SELL_STEPS[sellStepIndex(step) - 1];
    if (previous !== undefined) goTo(previous);
  };

  const uploadsBusy = () => photos.busy || video.busy;

  const onSaveAndExit = async () => {
    if (uploadsBusy()) {
      setNotice({ key: 'sell.upload.busy', tone: 'error' });
      return;
    }
    setSaving(true);
    const ok = await saver.flush();
    setSaving(false);
    if (ok) router.push(myListingsHref('draft'));
    else setNotice({ key: 'sell.nav.fix_errors', tone: 'error' });
  };

  const onSaveChanges = async () => {
    if (uploadsBusy()) {
      setNotice({ key: 'sell.upload.busy', tone: 'error' });
      return;
    }
    setSaving(true);
    const ok = await saver.flush();
    setSaving(false);
    setNotice(
      ok
        ? { key: 'sell.edit.saved', tone: 'success' }
        : { key: 'sell.nav.fix_errors', tone: 'error' },
    );
  };

  const applyCategory = async (categoryId: string) => {
    setPendingCategory(null);
    onEdit({ categoryId, details: {} });
    if (mode === 'draft') await saver.flush();
    router.push(`/sell/${id}/details`);
  };

  const onSelectCategory = (categoryId: string) => {
    if (values.categoryId !== null && mediaKey(values.categoryId) === mediaKey(categoryId)) {
      goTo('details');
      return;
    }
    if (Object.keys(values.details).length > 0) {
      setPendingCategory(categoryId);
      return;
    }
    void applyCategory(categoryId);
  };

  const onPublish = async () => {
    setPublishError(null);
    setPublishRetryAt(null);
    if (uploadsBusy()) {
      setPublishError('sell.upload.busy');
      return;
    }
    setPublishing(true);
    try {
      if (!(await saver.flush())) {
        setPublishError('sell.nav.fix_errors');
        return;
      }
      const { data, error, response } = await listingsPublish({ client, path: { id } });
      if (data !== undefined) {
        saver.reset(data);
        router.push(`/sell/${id}/published`);
        return;
      }
      const validation = validationErrorResponseSchema.safeParse(error);
      if (validation.success) {
        setPublishIssues(validation.data.issues);
        setPublishError('sell.nav.fix_errors');
        return;
      }
      if (response?.status === 409 && errorCode(error) === PROFILE_NOT_FOUND) {
        // The account has no profile any more: set it up, then come back here.
        await refreshUser();
        router.push(withNext(PROFILE_SETUP_PATH, `/sell/${id}/preview`));
        return;
      }
      const info = apiError(error);
      setPublishError(info.key);
      setPublishRetryAt(info.retryAt ?? null);
    } catch (thrown) {
      setPublishError(apiError(thrown).key);
    } finally {
      setPublishing(false);
    }
  };

  const place = findCategory(tree.tree ?? [], values.categoryId);
  const categoryName = place === null ? null : categoryLabel(place, language);

  /** Errors to show on a step: missing fields (after Next or Publish), server and client errors. */
  const errorsFor = (target: SellStep): Readonly<Record<string, string>> => ({
    ...(checkedSteps.has(target) || publishIssues.length > 0
      ? issuesToFields(sellStepIssues(target, checkedListing, fieldsForChecks))
      : {}),
    ...issuesToFields(publishIssues.filter((issue) => sellStepOfIssuePath(issue.path) === target)),
    ...snapshot.fieldErrors,
  });

  const localIssues = sellStepIssues('preview', checkedListing, fieldsForChecks);
  const stepsToFix = [
    ...new Set([
      ...stepsWithIssues(localIssues),
      ...stepsWithIssues(publishIssues),
      ...stepsOfFieldPaths(Object.keys(snapshot.fieldErrors)),
    ]),
  ].sort((a, b) => sellStepIndex(a) - sellStepIndex(b));

  const rejected = snapshot.saved.status === 'rejected';
  const rejectionText =
    snapshot.saved.rejectionReason === null
      ? null
      : moderationReasonText(snapshot.saved.rejectionReason, t, translateCode);
  const readOnlyKey: AppMessageKey =
    listing.status === 'reserved'
      ? 'sell.readonly.reserved'
      : listing.status === 'sold'
        ? 'sell.readonly.sold'
        : 'sell.readonly.removed';

  if (readOnly) {
    return (
      <div className={styles.page}>
        <h1 className={styles.pageTitle}>{t('sell.readonly.title')}</h1>
        <Notice>{t(readOnlyKey)}</Notice>
        <PreviewStep
          values={values}
          media={media}
          previews={previews}
          categoryName={categoryName}
          fields={fields}
          stepsToFix={[]}
          onGoTo={goTo}
          canEdit={false}
          publish={null}
        />
        <LinkButton href={myListingsHref()} variant="secondary">
          {t('myListings.title')}
        </LinkButton>
      </div>
    );
  }

  if (step === null) {
    return (
      <div className={styles.page}>
        <h1 className={styles.pageTitle}>
          {mode === 'edit' ? t('sell.edit.title') : t('sell.title')}
        </h1>
        <p role="status">{t('common.loading')}</p>
      </div>
    );
  }

  const text = STEP_TEXT[step];
  const isLast = step === 'preview';

  return (
    <div className={styles.page}>
      <h1 className={styles.pageTitle}>
        {mode === 'edit' ? t('sell.edit.title') : t('sell.title')}
      </h1>
      <WizardProgress step={step} canOpen={canOpen} onOpen={goTo} />
      {mode === 'draft' ? (
        <SaveIndicator
          status={snapshot.status}
          errorKey={snapshot.errorKey}
          onRetry={() => {
            void saver.retry();
          }}
        />
      ) : snapshot.dirty ? (
        <p className={styles.saveState} role="status">
          {t('sell.edit.unsaved')}
        </p>
      ) : null}
      {rejected ? (
        <Notice tone="error">
          <strong>{t('sell.rejected.title')}</strong>{' '}
          {rejectionText === null
            ? ''
            : rejectionText.fix === null
              ? `${rejectionText.reason} `
              : `${rejectionText.reason}: ${rejectionText.fix} `}
          {t('sell.rejected.body')}
        </Notice>
      ) : null}

      <section className={styles.stack} aria-labelledby="sell-step-heading">
        <h2 id="sell-step-heading" ref={headingRef} tabIndex={-1} className={styles.stepHeading}>
          {t(text.title)}
        </h2>
        <p className={styles.muted}>{t(text.subtitle)}</p>

        {step === 'category' ? (
          <>
            {categoryName === null ? null : (
              <p className={styles.small}>
                {t('sell.category.selected', { category: categoryName })}
              </p>
            )}
            <CategoryStep
              tree={tree.tree}
              loadError={tree.error}
              onRetry={tree.retry}
              selectedId={values.categoryId}
              onSelect={onSelectCategory}
            />
          </>
        ) : null}
        {step === 'details' ? (
          <DetailsStep
            values={values}
            onEdit={onEdit}
            errors={errorsFor('details')}
            fields={fields}
            fieldsError={category.error}
            onRetryFields={category.retry}
            categoryName={categoryName}
            readOnly={false}
          />
        ) : null}
        {step === 'photos' ? (
          <PhotosStep
            list={photos}
            items={photoItems}
            errors={errorsFor('photos')}
            readOnly={false}
          />
        ) : null}
        {step === 'video' ? (
          <VideoStep
            list={video}
            items={videoItems}
            errors={errorsFor('video')}
            readOnly={false}
            {...(readVideoDuration === undefined ? {} : { readDuration: readVideoDuration })}
          />
        ) : null}
        {step === 'price' ? (
          <PriceStep values={values} onEdit={onEdit} errors={errorsFor('price')} readOnly={false} />
        ) : null}
        {step === 'location' ? (
          <LocationStep
            values={values}
            onEdit={onEdit}
            errors={errorsFor('location')}
            defaultLocation={profile?.defaultLocation ?? null}
            readOnly={false}
            {...(geolocation === undefined ? {} : { geolocation })}
            {...(mapComponent === undefined ? {} : { mapComponent })}
          />
        ) : null}
        {step === 'preview' ? (
          <PreviewStep
            values={values}
            media={media}
            previews={previews}
            categoryName={categoryName}
            fields={fields}
            stepsToFix={stepsToFix}
            onGoTo={goTo}
            canEdit
            publish={
              mode === 'draft'
                ? {
                    label: rejected ? t('sell.publish.again') : t('sell.publish.button'),
                    busy: publishing,
                    error: publishError,
                    retryAt: publishRetryAt,
                    onPublish: () => {
                      void onPublish();
                    },
                  }
                : null
            }
          />
        ) : null}
      </section>

      {notice === null ? null : <Notice tone={notice.tone}>{translateCode(notice.key)}</Notice>}

      <div className={styles.footer}>
        {sellStepIndex(step) > 0 ? (
          <Button variant="secondary" onClick={onBack}>
            {t('sell.nav.back')}
          </Button>
        ) : null}
        {isLast ? null : <Button onClick={onNext}>{t('sell.nav.next')}</Button>}
        {mode === 'draft' ? (
          <Button
            variant="ghost"
            busy={saving}
            onClick={() => {
              void onSaveAndExit();
            }}
          >
            {t('sell.nav.exit')}
          </Button>
        ) : (
          <Button
            variant={isLast ? 'primary' : 'ghost'}
            busy={saving}
            disabled={!snapshot.dirty}
            onClick={() => {
              void onSaveChanges();
            }}
          >
            {t('sell.edit.save_changes')}
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={pendingCategory !== null}
        title={t('sell.category.change_confirm_title')}
        body={t('sell.category.change_confirm_body')}
        confirmLabel={t('sell.category.change_confirm')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => {
          if (pendingCategory !== null) void applyCategory(pendingCategory);
        }}
        onCancel={() => {
          setPendingCategory(null);
        }}
      />
    </div>
  );
}
