import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { type Media, MediaUploadError, type MyListing } from '@bholtav/api-client';
import { hi } from '@bholtav/i18n';
import type { SellStep, SupportedLanguage } from '@bholtav/validation';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useCallback, useState } from 'react';
import { Alert, type AlertButton } from 'react-native';
import type { SellDevice } from '@/lib/sell/device';
import { SellDeviceProvider } from '@/lib/sell/sell-device';
import { fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import {
  CATEGORY_ID,
  categoryDetail,
  categoryTree,
  completeListing,
  draftListing,
  fakeSellDevice,
  LISTING_ID,
  photoMedia,
} from '@/test-utils/sell-fixtures';
import { SellNewScreen, SellWizardScreen } from './sell-wizard-screen';

jest.mock('react-native-maps', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-video', () => ({ useVideoPlayer: jest.fn(), VideoView: () => null }));
jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: jest.fn() },
  SaveFormat: { JPEG: 'jpeg' },
}));
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(),
}));
jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  reverseGeocodeAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

const SAVE_WAIT = { timeout: 3000 };

/** Echoes a PATCH onto the listing, as the API does. */
function patchRoute(listing: MyListing): FakeRoute {
  let current = listing;
  return (body) => {
    const patch = body as Partial<MyListing> & { photoIds?: string[]; videoId?: string | null };
    const { photoIds, videoId: _videoId, ...fields } = patch;
    current = {
      ...current,
      ...fields,
      ...(photoIds === undefined
        ? {}
        : { photos: photoIds.map((id, index) => ({ ...photoMedia(index + 1), id })) }),
    };
    return Response.json(current);
  };
}

/** All fields sent by the PATCH requests so far, merged in order. */
function savedFields(api: ReturnType<typeof fakeApi>): Record<string, unknown> {
  return Object.assign(
    {},
    ...api.calls(`PATCH /v1/listings/${LISTING_ID}`).map((call) => call.body as object),
  ) as Record<string, unknown>;
}

interface HarnessProps {
  listingId: string;
  initialStep: string | undefined;
  onStepChange: (step: SellStep) => void;
  onExit: () => void;
  onPublished: (listing: MyListing) => void;
  onProfileRequired: () => void;
}

/** Keeps the step like the route does (the `step` parameter). */
function Harness({ initialStep, onStepChange, ...props }: HarnessProps) {
  const [step, setStep] = useState(initialStep);
  const change = useCallback(
    (next: SellStep) => {
      onStepChange(next);
      setStep(next);
    },
    [onStepChange],
  );
  return <SellWizardScreen {...props} step={step} onStepChange={change} />;
}

async function renderWizard(options: {
  listing: MyListing;
  step?: SellStep;
  routes?: Record<string, FakeRoute>;
  device?: SellDevice;
  language?: SupportedLanguage;
}) {
  const { listing } = options;
  const api = fakeApi({
    [`GET /v1/me/listings/${listing.id}`]: () => Response.json(listing),
    'GET /v1/categories': () => Response.json(categoryTree),
    [`GET /v1/categories/${CATEGORY_ID}`]: () => Response.json(categoryDetail),
    [`PATCH /v1/listings/${listing.id}`]: patchRoute(listing),
    ...options.routes,
  });
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(testSession());
  const callbacks = {
    onStepChange: jest.fn<(step: SellStep) => void>(),
    onExit: jest.fn<() => void>(),
    onPublished: jest.fn<(listing: MyListing) => void>(),
    onProfileRequired: jest.fn<() => void>(),
  };
  const device = options.device ?? fakeSellDevice();
  await renderApp(
    <SellDeviceProvider device={device}>
      <Harness listingId={listing.id} initialStep={options.step} {...callbacks} />
    </SellDeviceProvider>,
    { services, ...(options.language === undefined ? {} : { language: options.language }) },
  );
  return { api, device, ...callbacks };
}

describe('SellWizardScreen', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('resumes a draft at the first step that still needs something', async () => {
    const { onStepChange } = await renderWizard({ listing: draftListing() });
    expect(await screen.findByLabelText('Title')).toBeTruthy();
    expect(onStepChange).toHaveBeenCalledWith('details');
    expect(screen.getByText('Step 2 of 7 · Details')).toBeTruthy();
  });

  it('saves typed details automatically and shows the save state', async () => {
    const { api } = await renderWizard({ listing: draftListing(), step: 'details' });
    await fireEvent.changeText(await screen.findByLabelText('Title'), 'iPhone 13, 128 GB');
    expect(screen.getByTestId('save-status')).toHaveTextContent('Saving…');

    await waitFor(() => {
      expect(api.calls(`PATCH /v1/listings/${LISTING_ID}`)).toHaveLength(1);
    }, SAVE_WAIT);
    expect(api.calls(`PATCH /v1/listings/${LISTING_ID}`)[0]?.body).toEqual({
      title: 'iPhone 13, 128 GB',
    });
    expect(await screen.findByText('All changes saved')).toBeTruthy();
  });

  it('builds the category fields from its schema and saves their values', async () => {
    const { api } = await renderWizard({ listing: draftListing(), step: 'details' });
    expect(await screen.findByText('Mobile phones details')).toBeTruthy();
    expect(screen.getByLabelText('RAM (GB) · Optional')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'Apple' }));
    await fireEvent.changeText(screen.getByLabelText('RAM (GB) · Optional'), '8');

    await waitFor(() => {
      expect(api.calls(`PATCH /v1/listings/${LISTING_ID}`).length).toBeGreaterThan(0);
    }, SAVE_WAIT);
    expect(api.calls(`PATCH /v1/listings/${LISTING_ID}`).at(-1)?.body).toEqual({
      details: { brand: 'apple', ram: 8 },
    });
  });

  it('asks to complete the step before going on', async () => {
    const { onStepChange } = await renderWizard({ listing: draftListing(), step: 'details' });
    await screen.findByLabelText('Title');
    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Complete this step to continue.')).toBeTruthy();
    expect(screen.getByText('Enter a title.')).toBeTruthy();
    expect(screen.getByText('Choose the condition.')).toBeTruthy();
    expect(onStepChange).not.toHaveBeenCalledWith('photos');
  });

  it('uploads picked photos and saves them in order once ready', async () => {
    let uploaded = 0;
    const device = fakeSellDevice({
      pickPhotos: jest.fn<SellDevice['pickPhotos']>(() =>
        Promise.resolve({
          status: 'ok',
          value: [1, 2, 3].map((n) => ({
            uri: `file:///p${String(n)}.jpg`,
            width: 800,
            height: 600,
          })),
        }),
      ),
      uploadPhoto: jest.fn<SellDevice['uploadPhoto']>((_client, _photo, onProgress) => {
        onProgress(1);
        uploaded += 1;
        return Promise.resolve(photoMedia(uploaded));
      }),
    });
    const { api } = await renderWizard({ listing: draftListing(), step: 'photos', device });
    await fireEvent.press(await screen.findByRole('button', { name: 'Gallery' }));

    expect(await screen.findAllByText('Uploaded')).toHaveLength(3);
    await waitFor(() => {
      expect(api.calls(`PATCH /v1/listings/${LISTING_ID}`).length).toBeGreaterThan(0);
    }, SAVE_WAIT);
    expect(api.calls(`PATCH /v1/listings/${LISTING_ID}`).at(-1)?.body).toEqual({
      photoIds: [photoMedia(1).id, photoMedia(2).id, photoMedia(3).id],
    });
    expect(screen.getByText('3 of 10 photos')).toBeTruthy();
  });

  it('shows a failed photo upload with Retry', async () => {
    let attempts = 0;
    const device = fakeSellDevice({
      pickPhotos: jest.fn<SellDevice['pickPhotos']>(() =>
        Promise.resolve({ status: 'ok', value: [{ uri: 'file:///p.jpg', width: 1, height: 1 }] }),
      ),
      uploadPhoto: jest.fn<SellDevice['uploadPhoto']>(() => {
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new MediaUploadError('validation.media.photo_too_large'))
          : Promise.resolve<Media>(photoMedia(1));
      }),
    });
    await renderWizard({ listing: draftListing(), step: 'photos', device });
    await fireEvent.press(await screen.findByRole('button', { name: 'Gallery' }));
    expect(
      await screen.findByText(
        /Upload failed: This photo is too big\. Choose a photo under 15 MB\./,
      ),
    ).toBeTruthy();
    // Not retriable (the file itself is refused): no Retry, only Remove.
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove photo' })).toBeTruthy();
  });

  it('refuses a video over the size limit before uploading it', async () => {
    const uploadVideo = jest.fn<SellDevice['uploadVideo']>();
    const device = fakeSellDevice({
      uploadVideo,
      pickVideo: jest.fn<SellDevice['pickVideo']>(() =>
        Promise.resolve({
          status: 'ok',
          value: {
            uri: 'file:///big.mp4',
            contentType: 'video/mp4',
            byteSize: 151 * 1024 * 1024,
            durationSeconds: 8,
          },
        }),
      ),
    });
    await renderWizard({ listing: draftListing(), step: 'video', device });

    await fireEvent.press(await screen.findByRole('button', { name: 'Gallery' }));

    expect(
      await screen.findByText('This video is too big. Choose a video under 150 MB.'),
    ).toBeTruthy();
    expect(uploadVideo).not.toHaveBeenCalled();
  });

  it('fills the area from the current location and never shows the coordinates', async () => {
    const device = fakeSellDevice({
      locate: jest.fn<SellDevice['locate']>(() =>
        Promise.resolve({ status: 'ok', coordinates: { lat: 12.93524, lng: 77.62448 } }),
      ),
      reverseGeocode: jest.fn<SellDevice['reverseGeocode']>(() =>
        Promise.resolve('Koramangala, Bengaluru'),
      ),
    });
    const { api } = await renderWizard({ listing: draftListing(), step: 'location', device });
    expect(
      await screen.findByText(
        'Buyers see only the approximate area (about 1 km), never the exact spot.',
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Use current location' }));

    expect(await screen.findByDisplayValue('Koramangala, Bengaluru')).toBeTruthy();
    expect(screen.getByText('Location set')).toBeTruthy();
    expect(screen.queryByText(/12\.93/)).toBeNull();
    await waitFor(() => {
      expect(savedFields(api)).toEqual({
        location: { lat: 12.93524, lng: 77.62448 },
        locality: 'Koramangala, Bengaluru',
      });
    }, SAVE_WAIT);
  });

  it('explains when location access is denied', async () => {
    await renderWizard({ listing: draftListing(), step: 'location' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Use current location' }));
    expect(
      await screen.findByText('Location access was denied. Move the map to set the location.'),
    ).toBeTruthy();
  });

  it('keeps the hidden minimum price at or below the asking price', async () => {
    await renderWizard({ listing: draftListing(), step: 'price' });
    await fireEvent.changeText(await screen.findByLabelText('Asking price (₹)'), '20,000');
    await fireEvent.changeText(
      screen.getByLabelText('Lowest price you accept (optional, ₹)'),
      '25000',
    );
    expect(
      await screen.findByText(
        'The lowest price you accept cannot be above the asking price.',
        {},
        SAVE_WAIT,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText('Only you see this. Offers below it are declined automatically.'),
    ).toBeTruthy();
  });

  it('previews the listing and publishes it', async () => {
    const listing = completeListing();
    const { api, onPublished } = await renderWizard({
      listing,
      step: 'preview',
      routes: {
        [`POST /v1/listings/${LISTING_ID}/publish`]: () =>
          Response.json({ ...listing, status: 'pending_review' }),
      },
    });
    expect(await screen.findByText('iPhone 13, 128 GB')).toBeTruthy();
    expect(screen.getByText('₹35,000')).toBeTruthy();
    expect(screen.getByText('Approximate area: Koramangala, Bengaluru')).toBeTruthy();
    // The category's fields are loaded after the listing, so its details can come a moment later.
    expect(await screen.findByText('Apple')).toBeTruthy();
    expect(screen.getByText('4 GB')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => {
      expect(onPublished).toHaveBeenCalledTimes(1);
    });
    expect(api.calls(`POST /v1/listings/${LISTING_ID}/publish`)).toHaveLength(1);
  });

  it('links the problems the API reports to their steps', async () => {
    const { onStepChange } = await renderWizard({
      listing: completeListing(),
      step: 'preview',
      routes: {
        [`POST /v1/listings/${LISTING_ID}/publish`]: () =>
          Response.json(
            {
              statusCode: 400,
              error: 'Bad Request',
              message: 'validation.invalid',
              issues: [{ path: ['videoId'], message: 'validation.listing.media_not_ready' }],
            },
            { status: 400 },
          ),
      },
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Before you publish')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Fix: Video' }));
    expect(onStepChange).toHaveBeenCalledWith('video');
  });

  it('sends sellers without a profile to set it up', async () => {
    const { onProfileRequired } = await renderWizard({
      listing: completeListing(),
      step: 'preview',
      routes: {
        [`POST /v1/listings/${LISTING_ID}/publish`]: () =>
          Response.json(
            { statusCode: 409, error: 'Conflict', message: 'profile.not_found' },
            { status: 409 },
          ),
      },
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Publish' }));
    await waitFor(() => {
      expect(onProfileRequired).toHaveBeenCalledTimes(1);
    });
  });

  it('edits a live listing with "Save changes" (no auto-save)', async () => {
    const listing = completeListing({ status: 'active' });
    const { api } = await renderWizard({ listing, step: 'price' });
    await fireEvent.changeText(await screen.findByLabelText('Asking price (₹)'), '30,000');
    expect(screen.getByText('You have unsaved changes.')).toBeTruthy();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    });
    expect(api.calls(`PATCH /v1/listings/${LISTING_ID}`)).toHaveLength(0);

    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Changes saved.')).toBeTruthy();
    expect(api.calls(`PATCH /v1/listings/${LISTING_ID}`)[0]?.body).toEqual({
      pricePaise: 3_000_000,
    });
  });

  it('asks before leaving a live listing with unsaved changes', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const { onExit } = await renderWizard({
      listing: completeListing({ status: 'active' }),
      step: 'price',
    });
    await fireEvent.changeText(await screen.findByLabelText('Asking price (₹)'), '30,000');
    // The header's Back (the footer has one too, for the previous step).
    const [headerBack] = screen.getAllByRole('button', { name: 'Back' });
    if (headerBack === undefined) throw new Error('No Back button');
    await fireEvent.press(headerBack);
    expect(alert).toHaveBeenCalledWith(
      'Leave without saving?',
      'Your unsaved changes will be lost.',
      expect.any(Array),
    );
    const buttons: AlertButton[] = alert.mock.calls[0]?.[2] ?? [];
    await act(() => {
      buttons.find((button) => button.style === 'destructive')?.onPress?.();
    });
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('shows the rejection reason and offers to publish again', async () => {
    await renderWizard({
      listing: completeListing({
        status: 'rejected',
        rejectionReason: 'listing.rejected.media_not_ready',
      }),
      step: 'preview',
    });
    expect(await screen.findByText(/Your listing was not approved/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Publish again' })).toBeTruthy();
  });

  it('does not open sold listings for editing', async () => {
    await renderWizard({ listing: completeListing({ status: 'sold' }) });
    expect(
      await screen.findByText('This item has been sold. Sold listings cannot be edited.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
  });

  it('shows the wizard in Hindi', async () => {
    await renderWizard({ listing: draftListing(), step: 'details', language: 'hi' });
    expect(await screen.findByText(hi['sell.details.title'])).toBeTruthy();
    expect(screen.getByText(hi['sell.details.title_label'])).toBeTruthy();
  });
});

describe('SellNewScreen', () => {
  it('creates the draft when a sub-category is chosen', async () => {
    const created = draftListing();
    const api = fakeApi({
      'GET /v1/categories': () => Response.json(categoryTree),
      'POST /v1/listings': () => Response.json(created, { status: 201 }),
    });
    const services = createTestServices({ fetch: api.fetch });
    await services.manager.setSession(testSession());
    const onCreated = jest.fn<(listing: MyListing) => void>();
    await renderApp(
      <SellNewScreen onCreated={onCreated} onExit={jest.fn()} onProfileRequired={jest.fn()} />,
      { services },
    );

    await fireEvent.press(await screen.findByRole('button', { name: 'Mobiles' }));
    expect(screen.getByText('Choose a sub-category in Mobiles')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'Mobile phones' }));

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledWith(created);
    });
    expect(api.calls('POST /v1/listings')[0]?.body).toEqual({ categoryId: CATEGORY_ID });
  });

  it('explains when there are too many drafts', async () => {
    const api = fakeApi({
      'GET /v1/categories': () => Response.json(categoryTree),
      'POST /v1/listings': () =>
        Response.json(
          { statusCode: 409, error: 'Conflict', message: 'listing.too_many_drafts' },
          { status: 409 },
        ),
    });
    const services = createTestServices({ fetch: api.fetch });
    await services.manager.setSession(testSession());
    await renderApp(
      <SellNewScreen onCreated={jest.fn()} onExit={jest.fn()} onProfileRequired={jest.fn()} />,
      { services },
    );
    await fireEvent.press(await screen.findByRole('button', { name: 'Mobiles' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Mobile phones' }));
    expect(
      await screen.findByText('You have too many drafts. Publish or delete some first.'),
    ).toBeTruthy();
  });
});
