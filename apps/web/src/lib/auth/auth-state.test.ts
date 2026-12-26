import { describe, expect, it } from 'vitest';
import { makeSession } from '@/test-utils/fake-api';
import {
  areaForPath,
  canRender,
  redirectFor,
  safeNextPath,
  statusFromSession,
  withNext,
  type AuthStatus,
} from './auth-state';

describe('statusFromSession', () => {
  it('maps the session to signed-out / needs-profile / signed-in', () => {
    expect(statusFromSession(null)).toBe('signed-out');
    expect(statusFromSession(makeSession({ profileComplete: false }))).toBe('needs-profile');
    expect(statusFromSession(makeSession({ profileComplete: true }))).toBe('signed-in');
  });
});

describe('areaForPath', () => {
  it.each([
    ['/', 'public'],
    ['/search', 'public'],
    ['/login', 'auth'],
    ['/login/otp', 'auth'],
    ['/profile/setup', 'setup'],
    ['/profile', 'protected'],
    ['/profile/edit', 'protected'],
    ['/sell', 'protected'],
    ['/sell/0193b3a0-7c1e-7d2a-9f00-123456789abc/photos', 'protected'],
    ['/my-listings', 'protected'],
    ['/chats', 'protected'],
    ['/favorites', 'protected'],
    ['/saved-searches', 'protected'],
    ['/alerts', 'protected'],
    ['/recently-viewed', 'protected'],
    ['/settings/notifications', 'protected'],
    ['/orders/0193b3a0-7c1e-7d2a-9f00-123456789abc', 'protected'],
    ['/pay/0193b3a0-7c1e-7d2a-9f00-123456789abc', 'open'],
    ['/forgot-password', 'open'],
    ['/reset-password', 'open'],
    ['/settings/password', 'protected'],
    ['/selling-tips', 'public'],
    ['/loginx', 'public'],
  ])('%s is %s', (path, area) => {
    expect(areaForPath(path)).toBe(area);
  });
});

describe('safeNextPath (open redirect protection)', () => {
  it('keeps same-site paths with query and hash', () => {
    expect(safeNextPath('/sell')).toBe('/sell');
    expect(safeNextPath('/profile/edit?tab=1#top')).toBe('/profile/edit?tab=1#top');
    expect(safeNextPath(['/chats', '/other'])).toBe('/chats');
  });

  it.each([
    'https://evil.example/',
    '//evil.example/path',
    '/\\evil.example',
    '\\\\evil.example',
    'javascript:alert(1)',
    'sell',
    '',
    '/\u0000x',
    '/\tx',
    '/login',
    '/login/otp?next=/sell',
  ])('rejects %j', (value) => {
    expect(safeNextPath(value)).toBeNull();
  });

  it('rejects missing values', () => {
    expect(safeNextPath(undefined)).toBeNull();
    expect(safeNextPath(null)).toBeNull();
    expect(safeNextPath([])).toBeNull();
  });

  it('builds ?next= links', () => {
    expect(withNext('/login', '/sell?x=1')).toBe('/login?next=%2Fsell%3Fx%3D1');
    expect(withNext('/login', null)).toBe('/login');
  });
});

describe('redirectFor', () => {
  const at = (status: AuthStatus, path: string, next: string | null = null) =>
    redirectFor({ status, pathname: path.split('?')[0] ?? path, currentPath: path, next });

  it('waits while loading or offline', () => {
    for (const status of ['loading', 'offline'] as const) {
      expect(at(status, '/sell')).toBeNull();
      expect(at(status, '/login')).toBeNull();
    }
  });

  it('sends signed-out users from protected pages to sign-in with a return path', () => {
    expect(at('signed-out', '/sell')).toBe('/login?next=%2Fsell');
    expect(at('signed-out', '/profile/edit')).toBe('/login?next=%2Fprofile%2Fedit');
    expect(at('signed-out', '/profile/setup')).toBe('/login');
    expect(at('signed-out', '/')).toBeNull();
    expect(at('signed-out', '/search')).toBeNull();
    expect(at('signed-out', '/login/otp')).toBeNull();
  });

  it('sends users to sign-in when their session ends, even on a public page', () => {
    const ended = (path: string) =>
      redirectFor({
        status: 'signed-out',
        pathname: path,
        currentPath: path,
        next: null,
        sessionEnded: true,
      });
    expect(ended('/search')).toBe('/login?next=%2Fsearch');
    expect(ended('/profile')).toBe('/login?next=%2Fprofile');
    expect(ended('/login')).toBeNull();
  });

  it('keeps users without a profile on profile setup', () => {
    expect(at('needs-profile', '/profile/setup')).toBeNull();
    expect(at('needs-profile', '/login/otp?next=/sell', '/sell')).toBe(
      '/profile/setup?next=%2Fsell',
    );
    expect(at('needs-profile', '/chats')).toBe('/profile/setup?next=%2Fchats');
    expect(at('needs-profile', '/')).toBe('/profile/setup?next=%2F');
  });

  it('sends signed-in users away from sign-in and setup to next or home', () => {
    expect(at('signed-in', '/login')).toBe('/');
    expect(at('signed-in', '/login/email?next=/sell', '/sell')).toBe('/sell');
    expect(at('signed-in', '/profile/setup?next=/chats', '/chats')).toBe('/chats');
    expect(at('signed-in', '/sell')).toBeNull();
    expect(at('signed-in', '/')).toBeNull();
  });
});

describe('canRender', () => {
  it('shows each area only to the right users', () => {
    expect(canRender('loading', '/')).toBe(true);
    expect(canRender('needs-profile', '/')).toBe(false);
    expect(canRender('loading', '/sell')).toBe(false);
    expect(canRender('signed-in', '/sell')).toBe(true);
    expect(canRender('signed-out', '/login')).toBe(true);
    expect(canRender('signed-in', '/login')).toBe(false);
    expect(canRender('needs-profile', '/profile/setup')).toBe(true);
    expect(canRender('signed-in', '/profile/setup')).toBe(false);
  });
});
