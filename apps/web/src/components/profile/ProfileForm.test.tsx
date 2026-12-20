// @vitest-environment jsdom
import type { MyProfile } from '@bholtav/api-client';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { installFakeXhr } from '@/test-utils/fake-xhr';
import { renderWithProviders } from '@/test-utils/render';
import { ProfileForm } from './ProfileForm';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/profile/setup',
}));

/** A Geolocation that answers once with a position or an error code. */
function fakeGeolocation(answer: { lat: number; lng: number } | { code: number }): Geolocation {
  return {
    getCurrentPosition: (success: PositionCallback, failure?: PositionErrorCallback | null) => {
      if ('code' in answer) {
        failure?.({
          code: answer.code,
          message: 'x',
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        });
      } else {
        success({
          coords: { latitude: answer.lat, longitude: answer.lng, accuracy: 10 },
          timestamp: 0,
        } as GeolocationPosition);
      }
    },
    watchPosition: () => 0,
    clearWatch: () => undefined,
  };
}

function setup(options: {
  initial?: MyProfile | null;
  geolocation?: Geolocation;
  onSaved?: (profile: MyProfile) => boolean;
}) {
  const api = fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession({ profileComplete: false })),
    'PUT /v1/me/profile': async (request) =>
      Response.json({ ...makeProfile(), ...((await request.json()) as object) }),
  });
  const onSaved = vi.fn(options.onSaved ?? (() => true));
  renderWithProviders(
    <ProfileForm
      initial={options.initial ?? null}
      submitLabel="profile.setup.finish"
      onSaved={onSaved}
      {...(options.geolocation === undefined ? {} : { geolocation: options.geolocation })}
    />,
    { fetch: api.fetch },
  );
  return { api, onSaved };
}

const revokeObjectURL = vi.fn();

beforeEach(() => {
  revokeObjectURL.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:preview-1');
  URL.revokeObjectURL = revokeObjectURL;
});

afterEach(cleanup);

describe('ProfileForm', () => {
  it('validates the name on the client', () => {
    const { api } = setup({});
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(screen.getByText('Enter your name.')).toBeTruthy();
    expect(api.callsTo('PUT', '/v1/me/profile')).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'x'.repeat(61) } });
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(screen.getByText('Use at most 60 characters.')).toBeTruthy();
  });

  it('saves the whole profile with a rounded location and never shows the coordinates', async () => {
    const { api, onSaved } = setup({
      geolocation: fakeGeolocation({ lat: 12.971598765, lng: 77.594562345 }),
    });
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: '  Asha  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use my current location' }));
    expect(await screen.findByText('Location saved')).toBeTruthy();
    expect(document.body.textContent).not.toContain('12.97');
    expect(document.body.textContent).not.toContain('77.59');
    fireEvent.click(screen.getByRole('radio', { name: 'हिन्दी' }));
    fireEvent.click(screen.getByRole('button', { name: 'पूरा करें' }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(api.callsTo('PUT', '/v1/me/profile')[0]?.body).toEqual({
      displayName: 'Asha',
      defaultLocation: { lat: 12.9716, lng: 77.59456 },
      defaultLocality: null,
      preferredLanguage: 'hi',
    });
  });

  it('lets the user remove the location', async () => {
    const { api } = setup({ initial: makeProfile() });
    expect(screen.getByText('Location saved')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove location' }));
    expect(screen.getByRole('button', { name: 'Use my current location' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    await waitFor(() => {
      expect(api.callsTo('PUT', '/v1/me/profile')).toHaveLength(1);
    });
    expect(api.callsTo('PUT', '/v1/me/profile')[0]?.body).toEqual({
      displayName: 'Asha',
      defaultLocation: null,
      defaultLocality: 'Koramangala, Bengaluru',
      preferredLanguage: 'en',
    });
  });

  it('explains a denied location permission', async () => {
    setup({ geolocation: fakeGeolocation({ code: 1 }) });
    fireEvent.click(screen.getByRole('button', { name: 'Use my current location' }));
    expect(
      await screen.findByText('Location access was denied. You can type your area instead.'),
    ).toBeTruthy();
  });

  it('uploads a chosen photo and saves it with the profile', async () => {
    const mediaId = '0193b3a0-7c1e-7d2a-9f00-123456789abc';
    const media = {
      id: mediaId,
      purpose: 'avatar',
      status: 'pending_upload',
      failureReason: null,
      image: null,
      video: null,
      createdAt: '2026-12-20T00:00:00.000Z',
    };
    const variant = (size: number) => ({
      url: `http://localhost:9000/bholtav-media/images/${mediaId}/${String(size)}.webp`,
      width: size,
      height: size,
    });
    const api = fakeApi({
      'POST /v1/auth/refresh': () => Response.json(makeSession({ profileComplete: false })),
      'POST /v1/media/uploads': () =>
        Response.json(
          {
            media,
            upload: {
              method: 'POST',
              url: 'http://localhost:9000/bholtav-media',
              fields: { key: `uploads/${mediaId}` },
              expiresAt: '2026-12-20T00:10:00.000Z',
            },
          },
          { status: 201 },
        ),
      [`POST /v1/media/${mediaId}/complete`]: () =>
        Response.json({
          ...media,
          status: 'ready',
          image: {
            width: 600,
            height: 600,
            variants: { thumb: variant(96), medium: variant(256), large: variant(512) },
          },
        }),
      'PUT /v1/me/profile': async (request) =>
        Response.json({ ...makeProfile(), ...((await request.json()) as object) }),
    });
    // The file goes to storage (another origin) with XMLHttpRequest (upload progress).
    const storage = installFakeXhr(204);
    renderWithProviders(
      <ProfileForm initial={null} submitLabel="profile.setup.finish" onSaved={() => true} />,
      { fetch: api.fetch },
    );

    fireEvent.change(screen.getByLabelText(/Profile photo/), {
      target: { files: [new File(['x'], 'me.png', { type: 'image/png' })] },
    });
    const preview = screen.getByRole('img', { name: 'Preview of your chosen profile photo' });
    expect(preview.getAttribute('src')).toBe('blob:preview-1');
    expect(await screen.findByText('Photo uploaded. Save your profile to use it.')).toBeTruthy();
    expect(storage.requests).toHaveLength(1);
    expect(storage.requests[0]).toMatchObject({
      method: 'POST',
      url: 'http://localhost:9000/bholtav-media',
    });

    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Asha' } });
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    await waitFor(() => {
      expect(api.callsTo('PUT', '/v1/me/profile')).toHaveLength(1);
    });
    expect(api.callsTo('PUT', '/v1/me/profile')[0]?.body).toMatchObject({ avatarMediaId: mediaId });
    vi.unstubAllGlobals();
    cleanup();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview-1');
  });

  it('refuses photo types the server does not accept, before uploading', () => {
    const { api } = setup({});
    fireEvent.change(screen.getByLabelText(/Profile photo/), {
      target: { files: [new File(['x'], 'me.gif', { type: 'image/gif' })] },
    });
    expect(screen.getByRole('alert').textContent).not.toBe('');
    expect(api.callsTo('POST', '/v1/media/uploads')).toHaveLength(0);
  });

  it('shows server field errors', async () => {
    const api = fakeApi({
      'POST /v1/auth/refresh': () => Response.json(makeSession({ profileComplete: false })),
      'PUT /v1/me/profile': () =>
        Response.json(
          {
            statusCode: 400,
            error: 'Bad Request',
            message: 'validation.invalid',
            issues: [{ path: ['defaultLocality'], message: 'validation.locality.too_long' }],
          },
          { status: 400 },
        ),
    });
    renderWithProviders(
      <ProfileForm initial={makeProfile()} submitLabel="common.save" onSaved={() => true} />,
      { fetch: api.fetch },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This area name is too long.')).toBeTruthy();
  });
});
