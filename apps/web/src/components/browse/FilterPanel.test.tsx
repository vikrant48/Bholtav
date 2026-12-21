// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAuth } from '@/lib/auth/AuthProvider';
import { NOTHING_LOCKED, parseSearchState, type SearchState } from '@/lib/browse/search-url';
import { apiError, fakeApi } from '@/test-utils/fake-api';
import { CATEGORY_TREE, makeCategoryDetail } from '@/test-utils/listings';
import { renderWithProviders } from '@/test-utils/render';
import { makeFacets } from '@/test-utils/search';
import { FilterPanel, type FilterPanelProps } from './FilterPanel';

afterEach(cleanup);

type PanelProps = Partial<Omit<FilterPanelProps, 'client'>> & {
  onApply: (next: SearchState) => void;
};

/** The panel with the session's API client (category fields come from the fake API). */
function Panel(props: PanelProps) {
  const { client } = useAuth();
  return (
    <FilterPanel
      state={parseSearchState({ category: 'mobile-phones' })}
      categories={CATEGORY_TREE}
      locked={NOTHING_LOCKED}
      facets={makeFacets({
        attributes: [
          { kind: 'choice', key: 'brand', values: [{ value: 'apple', count: 3 }] },
          { kind: 'range', key: 'ram', min: 2, max: 12 },
        ],
      })}
      buyerLocation={null}
      client={client}
      {...props}
    />
  );
}

function renderPanel(props: PanelProps) {
  const api = fakeApi({
    'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid'),
    'GET /v1/categories/mobile-phones': () => Response.json(makeCategoryDetail()),
  });
  return { api, ...renderWithProviders(<Panel {...props} />, { fetch: api.fetch }) };
}

function appliedState(onApply: ReturnType<typeof vi.fn>): SearchState {
  const next = onApply.mock.calls[0]?.[0] as SearchState | undefined;
  if (next === undefined) throw new Error('onApply was not called');
  return next;
}

describe('FilterPanel', () => {
  it("shows the category's own filterable fields with counts and applies them", async () => {
    const onApply = vi.fn();
    renderPanel({ onApply });

    const apple = await screen.findByRole('checkbox', { name: 'Apple (3)' });
    expect(screen.getByRole('checkbox', { name: 'Samsung' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'More filters for this category' })).toBeTruthy();
    fireEvent.click(apple);
    const [priceMin, ramMin] = screen.getAllByLabelText('Min');
    if (priceMin === undefined || ramMin === undefined) throw new Error('fields');
    expect(ramMin.getAttribute('placeholder')).toBe('2');
    fireEvent.change(priceMin, { target: { value: '₹ 1,000' } });
    fireEvent.change(ramMin, { target: { value: '4' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Verified sellers only (6)' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Last 7 days (5)' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Good (7)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show results' }));

    expect(onApply).toHaveBeenCalledTimes(1);
    const next = appliedState(onApply);
    expect(next.category).toBe('mobile-phones');
    expect(next.priceMin).toBe(100_000);
    expect(next.priceMax).toBeUndefined();
    expect(next.conditions).toEqual(['good']);
    expect(next.verifiedOnly).toBe(true);
    expect(next.postedWithin).toBe('7d');
    expect(next.attributes).toEqual([
      { key: 'brand', values: ['apple'] },
      { key: 'ram', min: 4 },
    ]);
  });

  it('refuses a price range whose minimum is above its maximum', async () => {
    const onApply = vi.fn();
    renderPanel({ onApply });
    await screen.findByRole('checkbox', { name: 'Apple (3)' });
    const [priceMin] = screen.getAllByLabelText('Min');
    const [priceMax] = screen.getAllByLabelText('Max');
    if (priceMin === undefined || priceMax === undefined) throw new Error('fields');
    fireEvent.change(priceMin, { target: { value: '5000' } });
    fireEvent.change(priceMax, { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show results' }));
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByText('The lowest price must not be above the highest price.')).toBeTruthy();
  });

  it('drops the field filters when another category is chosen', async () => {
    const onApply = vi.fn();
    renderPanel({ onApply });
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Apple (3)' }));
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'tablets' } });
    await waitFor(() => {
      expect(screen.queryByRole('checkbox', { name: /Apple/ })).toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Show results' }));
    const next = appliedState(onApply);
    expect(next.category).toBe('tablets');
    expect(next.attributes).toEqual([]);
  });

  it('needs a location for the distance filter', () => {
    renderPanel({ onApply: vi.fn(), state: parseSearchState({}) });
    expect(screen.getByLabelText<HTMLSelectElement>('Distance').disabled).toBe(true);
    expect(screen.getByText('Set your location to filter by distance.')).toBeTruthy();
  });

  it('uses the buyer location for a distance filter', () => {
    const onApply = vi.fn();
    renderPanel({
      onApply,
      state: parseSearchState({}),
      buyerLocation: { lat: 12.97, lng: 77.59, city: 'bengaluru' },
    });
    fireEvent.change(screen.getByLabelText('Distance'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show results' }));
    const next = appliedState(onApply);
    expect(next.radiusKm).toBe(10);
    expect(next.location).toEqual({ lat: 12.97, lng: 77.59 });
  });

  it('hides what the page fixes and clears the rest at once', () => {
    const onApply = vi.fn();
    renderPanel({
      onApply,
      state: parseSearchState({
        category: 'mobile-phones',
        condition: 'good',
        lat: '19.08',
        lng: '72.88',
        radiusKm: '30',
      }),
      locked: { category: true, location: true },
    });
    expect(screen.queryByLabelText('Category')).toBeNull();
    expect(screen.queryByLabelText('Distance')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    const next = appliedState(onApply);
    expect(next.category).toBe('mobile-phones');
    expect(next.location).toEqual({ lat: 19.08, lng: 72.88 });
    expect(next.radiusKm).toBe(30);
    expect(next.conditions).toEqual([]);
  });
});
