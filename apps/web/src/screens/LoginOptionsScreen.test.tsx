// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { LoginOptionsScreen } from './LoginOptionsScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/login',
}));

const api = () => fakeApi({ 'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid') });

beforeEach(() => {
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
});

afterEach(() => {
  cleanup();
  document.head.querySelectorAll('script').forEach((script) => {
    script.remove();
  });
});

describe('LoginOptionsScreen', () => {
  it('offers phone first and email, and hides Google/Apple when they are not configured', () => {
    renderWithProviders(
      <LoginOptionsScreen next="/sell" googleClientId={null} apple={null} phone />,
      {
        fetch: api().fetch,
      },
    );
    const links = screen.getAllByRole('link');
    expect(links[0]?.textContent).toBe('Continue with phone');
    expect(links[0]?.getAttribute('href')).toBe('/login/phone?next=%2Fsell');
    expect(screen.getByRole('link', { name: 'Continue with email' }).getAttribute('href')).toBe(
      '/login/email?next=%2Fsell',
    );
    expect(screen.queryByRole('group', { name: 'Continue with Google' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue with Apple' })).toBeNull();
    expect(document.querySelector('script[src*="accounts.google.com"]')).toBeNull();
    expect(document.querySelector('script[src*="appleid.cdn-apple.com"]')).toBeNull();
  });

  it('hides phone sign-in when SMS is not set up, and makes email the main choice', () => {
    renderWithProviders(
      <LoginOptionsScreen next={null} googleClientId={null} apple={null} phone={false} />,
      { fetch: api().fetch },
    );
    expect(screen.queryByRole('link', { name: 'Continue with phone' })).toBeNull();
    expect(screen.getAllByRole('link')[0]?.textContent).toBe('Continue with email');
    expect(screen.getByText('Use your email, or continue with another account.')).toBeTruthy();
    expect(screen.queryByText(/mobile number/)).toBeNull();
  });

  it('shows Google and Apple when configured', () => {
    renderWithProviders(
      <LoginOptionsScreen
        next={null}
        googleClientId="123.apps.googleusercontent.com"
        apple={{ serviceId: 'in.bholtav.web', redirectUri: 'https://bhavbol.com/login' }}
        phone
      />,
      { fetch: api().fetch },
    );
    expect(screen.getByRole('group', { name: 'Continue with Google' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue with Apple' })).toBeTruthy();
    expect(
      document.querySelector('script[src="https://accounts.google.com/gsi/client"]'),
    ).not.toBeNull();
  });

  it('hides Apple where the nonce cannot be hashed (insecure context)', () => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    renderWithProviders(
      <LoginOptionsScreen
        next={null}
        googleClientId={null}
        apple={{ serviceId: 'in.bholtav.web', redirectUri: 'https://bhavbol.com/login' }}
        phone
      />,
      { fetch: api().fetch },
    );
    expect(screen.queryByRole('button', { name: 'Continue with Apple' })).toBeNull();
  });
});
