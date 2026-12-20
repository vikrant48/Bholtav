// @vitest-environment jsdom
import type { MyProfile } from '@bholtav/api-client';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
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

  it('previews a chosen photo but says it is not saved yet', () => {
    setup({});
    const input = screen.getByLabelText(/Profile photo/);
    const file = new File(['x'], 'me.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });
    const preview = screen.getByRole('img', { name: 'Preview of your chosen profile photo' });
    expect(preview.getAttribute('src')).toBe('blob:preview-1');
    expect(
      screen.getByText('Photo upload is coming in a later update, so your photo is not saved yet.'),
    ).toBeTruthy();
    cleanup();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview-1');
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
