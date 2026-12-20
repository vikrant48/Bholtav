import { describe, expect, it, jest } from '@jest/globals';
import { type Media, MediaUploadError, type MyProfile } from '@bholtav/api-client';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { CurrentLocationResult } from '@/lib/location';
import type { PickedPhoto } from '@/lib/photo-picker';
import { buildProfileRequest, emptyProfileValues } from '@/lib/profile-form';
import { apiError, fakeApi, type FakeRoute } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { ProfileForm } from './profile-form';

jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));

function savedProfile(body: unknown): MyProfile {
  return {
    ...(body as Omit<MyProfile, 'avatar' | 'updatedAt'>),
    avatar: null,
    updatedAt: '2026-12-20T10:00:00.000Z',
  };
}

async function renderForm(
  routes: Record<string, FakeRoute>,
  options: {
    locate?: () => Promise<CurrentLocationResult>;
    pickPhoto?: () => Promise<PickedPhoto | null>;
    uploadPhoto?: (photo: PickedPhoto, signal: AbortSignal) => Promise<Media>;
  } = {},
) {
  const api = fakeApi(routes);
  const onSaved = jest.fn();
  const services = createTestServices({ fetch: api.fetch });
  await renderApp(
    <ProfileForm
      initialValues={emptyProfileValues('en')}
      submitLabel="Finish"
      onSaved={onSaved}
      locate={options.locate ?? (() => Promise.resolve({ status: 'denied' }))}
      pickPhoto={options.pickPhoto ?? (() => Promise.resolve(null))}
      {...(options.uploadPhoto === undefined ? {} : { uploadPhoto: options.uploadPhoto })}
    />,
    { services },
  );
  return { api, onSaved };
}

const saveOk: FakeRoute = (body) => Response.json(savedProfile(body));

describe('buildProfileRequest', () => {
  it('trims, turns an empty area into null and keeps the location', () => {
    const result = buildProfileRequest({
      avatarUrl: null,
      displayName: '  Asha  ',
      location: { lat: 12.93524, lng: 77.62448 },
      locality: '   ',
      language: 'hi',
    });
    expect(result.success && result.data).toEqual({
      displayName: 'Asha',
      defaultLocation: { lat: 12.93524, lng: 77.62448 },
      defaultLocality: null,
      preferredLanguage: 'hi',
    });
  });

  it('rejects an empty name with an i18n key', () => {
    const result = buildProfileRequest(emptyProfileValues('en'));
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('validation.display_name.required');
  });
});

describe('ProfileForm', () => {
  it('shows a translated error and sends nothing when the name is empty', async () => {
    const { api } = await renderForm({ 'PUT /v1/me/profile': saveOk });
    await fireEvent.press(screen.getByRole('button', { name: 'Finish' }));
    expect(screen.getByText('Enter your name.')).toBeTruthy();
    expect(api.requests).toHaveLength(0);
  });

  it('saves name, location, area and language with PUT /v1/me/profile', async () => {
    const { api, onSaved } = await renderForm(
      { 'PUT /v1/me/profile': saveOk },
      {
        locate: () =>
          Promise.resolve({ status: 'ok', coordinates: { lat: 12.93524, lng: 77.62448 } }),
      },
    );

    await fireEvent.changeText(screen.getByLabelText('Your name'), 'Asha Rao');
    await fireEvent.press(screen.getByRole('button', { name: 'Use my current location' }));
    expect(await screen.findByText('Location saved')).toBeTruthy();
    // The exact point is never shown.
    expect(screen.queryByText(/12\.93/)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Area or city'), 'Koramangala, Bengaluru');
    await fireEvent.press(screen.getByRole('radio', { name: 'हिन्दी' }));
    // The language applies at once (the submit label comes from the caller).
    expect(screen.getByText('आपका नाम')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Finish' }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(api.calls('PUT /v1/me/profile')[0]?.body).toEqual({
      displayName: 'Asha Rao',
      defaultLocation: { lat: 12.93524, lng: 77.62448 },
      defaultLocality: 'Koramangala, Bengaluru',
      preferredLanguage: 'hi',
    });
  });

  it('can remove the location again', async () => {
    const { api, onSaved } = await renderForm(
      { 'PUT /v1/me/profile': saveOk },
      { locate: () => Promise.resolve({ status: 'ok', coordinates: { lat: 1, lng: 2 } }) },
    );
    await fireEvent.changeText(screen.getByLabelText('Your name'), 'Asha');
    await fireEvent.press(screen.getByRole('button', { name: 'Use my current location' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove location' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Finish' }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole('button', { name: 'Use my current location' })).toBeTruthy();
    expect(api.calls('PUT /v1/me/profile')[0]?.body).toMatchObject({ defaultLocation: null });
  });

  it('explains when location permission is denied', async () => {
    await renderForm({});
    await fireEvent.press(screen.getByRole('button', { name: 'Use my current location' }));
    expect(
      await screen.findByText('Location access was denied. You can type your area instead.'),
    ).toBeTruthy();
  });

  it('uploads a picked photo and saves it with the profile', async () => {
    const photo: PickedPhoto = {
      uri: 'file:///photo.jpg',
      contentType: 'image/jpeg',
      fileSize: 2048,
    };
    const mediaId = '0193b3a0-7c1e-7d2a-9f00-123456789abc';
    const uploadPhoto = jest.fn((picked: PickedPhoto) => {
      expect(picked).toEqual(photo);
      return Promise.resolve({ id: mediaId, status: 'ready' } as Media);
    });
    const { api } = await renderForm(
      { 'PUT /v1/me/profile': saveOk },
      { pickPhoto: () => Promise.resolve(photo), uploadPhoto },
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Choose photo' }));
    expect(await screen.findByLabelText('Selected profile photo')).toBeTruthy();
    expect(await screen.findByText('Photo uploaded. Save your profile to use it.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('Your name'), 'Asha');
    await fireEvent.press(screen.getByRole('button', { name: 'Finish' }));
    await waitFor(() => {
      expect(api.calls('PUT /v1/me/profile')).toHaveLength(1);
    });
    expect(api.calls('PUT /v1/me/profile')[0]?.body).toMatchObject({ avatarMediaId: mediaId });
  });

  it('explains a refused photo and does not save it', async () => {
    const { api } = await renderForm(
      { 'PUT /v1/me/profile': saveOk },
      {
        pickPhoto: () =>
          Promise.resolve({ uri: 'file:///a.heic', contentType: 'image/heic', fileSize: 10 }),
        uploadPhoto: () => Promise.reject(new MediaUploadError('media.unsupported_type')),
      },
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Choose photo' }));
    await waitFor(() => {
      expect(screen.queryByText('Uploading photo…')).toBeNull();
    });
    await fireEvent.changeText(screen.getByLabelText('Your name'), 'Asha');
    await fireEvent.press(screen.getByRole('button', { name: 'Finish' }));
    await waitFor(() => {
      expect(api.calls('PUT /v1/me/profile')).toHaveLength(1);
    });
    expect(api.calls('PUT /v1/me/profile')[0]?.body).not.toHaveProperty('avatarMediaId');
  });

  it('shows the API field error', async () => {
    await renderForm({
      'PUT /v1/me/profile': () =>
        Response.json(
          {
            statusCode: 400,
            error: 'Bad Request',
            message: 'validation.invalid',
            issues: [{ path: ['displayName'], message: 'validation.display_name.too_long' }],
          },
          { status: 400 },
        ),
    });
    await fireEvent.changeText(screen.getByLabelText('Your name'), 'Asha');
    await fireEvent.press(screen.getByRole('button', { name: 'Finish' }));
    expect(await screen.findByText('Use at most 60 characters.')).toBeTruthy();
  });

  it('shows a general error when saving fails', async () => {
    await renderForm({ 'PUT /v1/me/profile': () => apiError(500, 'internal') });
    await fireEvent.changeText(screen.getByLabelText('Your name'), 'Asha');
    await fireEvent.press(screen.getByRole('button', { name: 'Finish' }));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
  });
});
