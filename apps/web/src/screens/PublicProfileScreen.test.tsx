// @vitest-environment jsdom
import { createTranslator } from '@bholtav/i18n';
import type { PublicProfile, Review } from '@bholtav/validation';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { webCatalogs } from '@/lib/i18n/catalogs';
import { fakeApi, makeSession } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { PublicProfileScreen } from './PublicProfileScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => window.location.pathname,
}));

const t = createTranslator('en', webCatalogs);
const USER_ID = '0193b3a0-7c1e-7d2a-9f00-00000000b002';
const NEXT_CURSOR = 'eyJ2IjoiMjA5OS0xMi0xMCJ9';

const PROFILE: PublicProfile = {
  id: USER_ID,
  displayName: 'Ravi',
  avatarUrl: null,
  memberSince: '2026-01-01',
  city: 'Koramangala, Bengaluru',
  trust: {
    score: 76,
    isNew: false,
    badges: ['phone_verified', 'top_rated'],
    ratingAvg: 4.7,
    ratingCount: 3,
    completedSales: 4,
    responseTime: 'within_day',
  },
  activeListingsCount: 2,
};

function review(n: number, overrides: Partial<Review> = {}): Review {
  return {
    id: `0193b3a0-7c1e-7d2a-9f00-00000000c${String(n).padStart(3, '0')}`,
    rating: 5,
    comment: `Review number ${String(n)}`,
    reviewerRole: 'buyer',
    reviewer: {
      id: '0193b3a0-7c1e-7d2a-9f00-00000000b009',
      displayName: 'Meera',
      avatarUrl: null,
    },
    createdAt: '2026-12-10T10:00:00.000Z',
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PublicProfileScreen', () => {
  it('shows the trust summary and the reviews, and loads more reviews on request', async () => {
    const api = fakeApi({
      'POST /v1/auth/refresh': () => Response.json(makeSession()),
      [`GET /v1/users/${USER_ID}/reviews`]: () =>
        Response.json({
          items: [review(3, { rating: 4, comment: null, reviewerRole: 'seller' })],
          nextCursor: null,
        }),
    });
    renderWithProviders(
      <PublicProfileScreen
        profile={PROFILE}
        reviews={{
          items: [review(1), review(2, { reviewer: { ...review(2).reviewer, displayName: null } })],
          nextCursor: NEXT_CURSOR,
        }}
        t={t}
        language="en"
      />,
      { fetch: api.fetch },
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Ravi' })).toBeTruthy();
    expect(screen.getByText('Member since January 2026')).toBeTruthy();
    expect(screen.getByText('Koramangala, Bengaluru')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Trust Score 76 out of 100' })).toBeTruthy();
    expect(screen.getByText('Top rated')).toBeTruthy();
    expect(screen.getByText('2 items for sale')).toBeTruthy();

    const reviews = within(screen.getByRole('region', { name: /Reviews/ }));
    expect(reviews.getByText('Review number 1')).toBeTruthy();
    // A deleted reviewer is shown as such.
    expect(reviews.getByText('Deleted user')).toBeTruthy();
    expect(reviews.getAllByRole('img', { name: 'Rated 5 out of 5' })).toHaveLength(2);

    fireEvent.click(reviews.getByRole('button', { name: 'Show more reviews' }));

    expect(await reviews.findByRole('img', { name: 'Rated 4 out of 5' })).toBeTruthy();
    expect(reviews.getByText('Review from a seller')).toBeTruthy();
    expect(reviews.getByText('You have seen all reviews.')).toBeTruthy();
    expect(reviews.queryByRole('button', { name: 'Show more reviews' })).toBeNull();
    const [call] = api.callsTo('GET', `/v1/users/${USER_ID}/reviews`);
    expect(call?.url.searchParams.get('cursor')).toBe(NEXT_CURSOR);
  });
});
