// @vitest-environment jsdom
import { createTranslator } from '@bholtav/i18n';
import type { TrustSummary } from '@bholtav/validation';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { webCatalogs } from '@/lib/i18n/catalogs';
import { TrustSummaryView } from './TrustSummaryView';

const t = createTranslator('en', webCatalogs);

const NEW_USER: TrustSummary = {
  score: null,
  isNew: true,
  badges: ['new', 'phone_verified'],
  ratingAvg: null,
  ratingCount: 0,
  completedSales: 0,
  responseTime: null,
};

const TRUSTED: TrustSummary = {
  score: 82,
  isNew: false,
  badges: ['phone_verified', 'id_verified', 'top_rated', 'quick_responder', 'experienced_seller'],
  ratingAvg: 4.6,
  ratingCount: 12,
  completedSales: 14,
  responseTime: 'within_hour',
};

afterEach(cleanup);

describe('TrustSummaryView (seller card)', () => {
  it('shows "New" instead of a score for a user without a completed deal', () => {
    render(<TrustSummaryView trust={NEW_USER} t={t} language="en" />);

    expect(screen.getByText('New')).toBeTruthy();
    expect(screen.queryByRole('img', { name: /Trust Score \d+ out of 100/ })).toBeNull();
    const badges = screen.getByRole('list', { name: 'Badges' });
    // "New" is shown in place of the score, not again as a chip.
    expect(
      within(badges)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Phone verifiedVerified their mobile number. The number is never shown.']);
    expect(screen.getByText('No ratings yet')).toBeTruthy();
    expect(screen.getByText('0 sold')).toBeTruthy();
  });

  it('shows the score, every badge with its explanation, rating, sales and response time', () => {
    render(<TrustSummaryView trust={TRUSTED} t={t} language="en" explain />);

    expect(screen.getByRole('img', { name: 'Trust Score 82 out of 100' }).textContent).toBe(
      '82/100',
    );
    expect(screen.queryByText('New')).toBeNull();
    const badges = within(screen.getByRole('list', { name: 'Badges' }));
    for (const label of [
      'Phone verified',
      'ID verified',
      'Top rated',
      'Quick responder',
      'Experienced seller',
    ]) {
      expect(badges.getByText(label)).toBeTruthy();
    }
    // The explanation is there for tap / keyboard (details) and hover (title).
    expect(badges.getByText('Top rated').getAttribute('title')).toBe(
      'Average rating of 4.5 or more from at least 5 reviews.',
    );
    expect(screen.getByText('4.6 ★ (12)')).toBeTruthy();
    expect(screen.getByText('14 sold')).toBeTruthy();
    expect(screen.getByText('Usually replies within an hour')).toBeTruthy();
    expect(screen.getByText('What is the Trust Score?')).toBeTruthy();
  });
});
