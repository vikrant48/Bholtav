import { describe, expect, it, jest } from '@jest/globals';
import type { PublicProfile, Review, ReviewsPage } from '@bholtav/validation';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { SELLER_ID } from '@/test-utils/buy-fixtures';
import { apiError, fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { uuid } from '@/test-utils/sell-fixtures';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { PublicProfileScreen } from './public-profile-screen';

const PROFILE: PublicProfile = {
  id: SELLER_ID,
  displayName: 'Ravi',
  avatarUrl: null,
  memberSince: '2026-06-01',
  city: 'Koramangala, Bengaluru',
  trust: {
    score: 76,
    isNew: false,
    badges: ['phone_verified', 'quick_responder'],
    ratingAvg: 4.5,
    ratingCount: 3,
    completedSales: 1,
    responseTime: 'within_hour',
  },
  activeListingsCount: 2,
};

function review(n: number, overrides: Partial<Review> = {}): Review {
  return {
    id: uuid(1900 + n),
    rating: 5,
    comment: `Review number ${String(n)}`,
    reviewerRole: 'buyer',
    reviewer: { id: uuid(1950 + n), displayName: `Buyer ${String(n)}`, avatarUrl: null },
    createdAt: '2026-12-21T10:00:00.000Z',
    ...overrides,
  };
}

async function renderProfile(routes: Record<string, FakeRoute>) {
  const api = fakeApi(routes);
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(testSession());
  await renderApp(<PublicProfileScreen userId={SELLER_ID} onBack={jest.fn<() => void>()} />, {
    services,
  });
  return { api };
}

describe('PublicProfileScreen', () => {
  it('shows the trust summary and the reviews page by page', async () => {
    const first: ReviewsPage = {
      items: [
        review(1),
        review(2, { reviewer: { id: uuid(1999), displayName: null, avatarUrl: null } }),
      ],
      nextCursor: 'cursor-2',
    };
    const second: ReviewsPage = {
      items: [review(3, { rating: 3, comment: null })],
      nextCursor: null,
    };
    const { api } = await renderProfile({
      [`GET /v1/users/${SELLER_ID}/profile`]: () => Response.json(PROFILE),
      [`GET /v1/users/${SELLER_ID}/reviews`]: (_body, request) =>
        Response.json(new URL(request.url).searchParams.get('cursor') === null ? first : second),
    });

    expect(await screen.findByText('Ravi')).toBeTruthy();
    expect(screen.getByText('Koramangala, Bengaluru')).toBeTruthy();
    expect(screen.getByText(/Member since/)).toBeTruthy();
    expect(screen.getByText('76/100')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Quick responder' })).toBeTruthy();
    expect(screen.getByText('4.5 ★ (3)')).toBeTruthy();
    expect(screen.getByText('1 sold')).toBeTruthy();
    expect(screen.getByText('2 items for sale')).toBeTruthy();

    expect(await screen.findByText('Review number 1')).toBeTruthy();
    // A deleted reviewer is shown without a name.
    expect(screen.getByText('Deleted user')).toBeTruthy();
    expect(screen.queryByText('Review number 3')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Show more reviews' }));
    expect(await screen.findByText('Buyer 3')).toBeTruthy();
    expect(screen.getByLabelText('Rated 3 out of 5')).toBeTruthy();
    expect(screen.getByText('You have seen all reviews.')).toBeTruthy();
    await waitFor(() => {
      expect(api.calls(`GET /v1/users/${SELLER_ID}/reviews`)).toHaveLength(2);
    });
  });

  it('explains when the profile is not available', async () => {
    await renderProfile({
      [`GET /v1/users/${SELLER_ID}/profile`]: () => apiError(404, 'user.not_found'),
    });
    expect(await screen.findByText('This profile is not available.')).toBeTruthy();
  });
});
