import { describe, expect, it, jest } from '@jest/globals';
import type { TrustSummary } from '@bholtav/validation';
import { fireEvent, screen } from '@testing-library/react-native';
import { publicListing, SELLER_ID } from '@/test-utils/buy-fixtures';
import { fakeApi } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { SellerCard, type SellerCardSeller } from './seller-card';

function seller(trust: Partial<TrustSummary>): SellerCardSeller {
  const base = publicListing().seller;
  return { ...base, trust: { ...base.trust, ...trust } };
}

async function renderCard(card: SellerCardSeller, onOpenProfile?: (userId: string) => void) {
  const services = createTestServices({ fetch: fakeApi({}).fetch });
  await renderApp(
    <SellerCard seller={card} {...(onOpenProfile === undefined ? {} : { onOpenProfile })} />,
    { services },
  );
}

describe('SellerCard', () => {
  it('shows "New" instead of a score until the first completed deal', async () => {
    await renderCard(seller({ score: null, isNew: true, badges: ['new', 'phone_verified'] }));
    expect(screen.getByTestId('trust-new')).toBeTruthy();
    expect(screen.getByText('New')).toBeTruthy();
    expect(screen.queryByTestId('trust-score')).toBeNull();
    // "New" is shown in place of the score, not again as a badge chip.
    expect(screen.queryByTestId('trust-badge-new')).toBeNull();
    expect(screen.getByRole('button', { name: 'Phone verified' })).toBeTruthy();
    expect(screen.getByText(/No ratings yet/)).toBeTruthy();
  });

  it('shows the score, badges with explanations, rating, sales and response time', async () => {
    const onOpenProfile = jest.fn<(userId: string) => void>();
    await renderCard(
      seller({
        score: 82,
        isNew: false,
        badges: ['phone_verified', 'top_rated', 'experienced_seller'],
        ratingAvg: 4.75,
        ratingCount: 12,
        completedSales: 14,
        responseTime: 'within_hour',
      }),
      onOpenProfile,
    );
    expect(screen.getByLabelText('Trust Score 82 out of 100')).toBeTruthy();
    expect(screen.getByText('82/100')).toBeTruthy();
    expect(screen.queryByTestId('trust-new')).toBeNull();
    expect(screen.getByText('4.8 ★ (12) · 14 sold')).toBeTruthy();
    expect(screen.getByText('Usually replies within an hour')).toBeTruthy();

    const topRated = screen.getByRole('button', { name: 'Top rated' });
    expect(screen.queryByText(/at least 5 reviews/)).toBeNull();
    await fireEvent.press(topRated);
    expect(screen.getByText('Average rating of 4.5 or more from at least 5 reviews.')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'View profile: Ravi' }));
    expect(onOpenProfile).toHaveBeenCalledWith(SELLER_ID);
  });
});
