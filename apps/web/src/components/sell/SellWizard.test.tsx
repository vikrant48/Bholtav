// @vitest-environment jsdom
import type { MyListing } from '@bholtav/api-client';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import {
  CATEGORY_TREE,
  LEAF_ID,
  LISTING_ID,
  makeCategoryDetail,
  makeCompleteListing,
  makeListing,
  OTHER_LEAF_ID,
} from '@/test-utils/listings';
import { renderWithProviders } from '@/test-utils/render';
import { SellWizard } from './SellWizard';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/sell',
}));

type Handler = (request: Request) => Response | Promise<Response>;

/** The API with one listing; PATCH applies the body to it. */
function setup(listing: MyListing, extra: Record<string, Handler> = {}) {
  let current = listing;
  const api = fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    [`GET /v1/me/listings/${LISTING_ID}`]: () => Response.json(current),
    'GET /v1/categories': () => Response.json({ items: CATEGORY_TREE }),
    [`GET /v1/categories/${LEAF_ID}`]: () => Response.json(makeCategoryDetail()),
    [`GET /v1/categories/${OTHER_LEAF_ID}`]: () => Response.json(makeCategoryDetail([])),
    [`PATCH /v1/listings/${LISTING_ID}`]: async (request) => {
      current = { ...current, ...((await request.json()) as Partial<MyListing>) };
      return Response.json(current);
    },
    ...extra,
  });
  return { api };
}

const AUTO_SAVE_WAIT = { timeout: 3000 };

beforeEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

afterEach(cleanup);

describe('SellWizard', () => {
  it('resumes a draft at its first incomplete step', async () => {
    const { api } = setup(makeListing());
    renderWithProviders(<SellWizard listingId={LISTING_ID} step={null} />, { fetch: api.fetch });
    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith(`/sell/${LISTING_ID}/details`);
    });
  });

  it('shows "not available" for an ID that is not a listing ID', () => {
    const { api } = setup(makeListing());
    renderWithProviders(<SellWizard listingId="not-an-id" step="details" />, {
      fetch: api.fetch,
    });
    expect(screen.getByText('This listing is not available.')).toBeTruthy();
    expect(api.callsTo('GET', '/v1/me/listings/not-an-id')).toHaveLength(0);
  });

  it('shows the progress and auto-saves the details', async () => {
    const { api } = setup(makeListing());
    renderWithProviders(<SellWizard listingId={LISTING_ID} step="details" />, {
      fetch: api.fetch,
    });
    const title = await screen.findByLabelText('Title');
    expect(screen.getByText(/Step 2 of 7/)).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Progress of your listing' })).toBeTruthy();

    fireEvent.change(title, { target: { value: 'iPhone 13, 128 GB' } });
    fireEvent.click(screen.getByRole('radio', { name: /Like new/ }));
    await waitFor(() => {
      expect(api.callsTo('PATCH', `/v1/listings/${LISTING_ID}`)).toHaveLength(1);
    }, AUTO_SAVE_WAIT);
    expect(api.callsTo('PATCH', `/v1/listings/${LISTING_ID}`)[0]?.body).toEqual({
      title: 'iPhone 13, 128 GB',
      condition: 'like_new',
    });
    expect(await screen.findByText('All changes saved')).toBeTruthy();
  });

  it('builds the category fields and saves their values', async () => {
    const { api } = setup(makeListing());
    renderWithProviders(<SellWizard listingId={LISTING_ID} step="details" />, {
      fetch: api.fetch,
    });
    const brand = await screen.findByLabelText('Brand');
    expect(screen.getByText('Mobiles › Mobile phones details')).toBeTruthy();
    fireEvent.change(brand, { target: { value: 'apple' } });
    fireEvent.change(screen.getByLabelText('RAM (GB) – Optional'), { target: { value: '6' } });
    await waitFor(() => {
      expect(api.callsTo('PATCH', `/v1/listings/${LISTING_ID}`)).toHaveLength(1);
    }, AUTO_SAVE_WAIT);
    expect(api.callsTo('PATCH', `/v1/listings/${LISTING_ID}`)[0]?.body).toEqual({
      details: { brand: 'apple', ram: 6 },
    });
  });

  it('shows what is missing when Next is pressed on an incomplete step', async () => {
    const { api } = setup(makeListing());
    renderWithProviders(<SellWizard listingId={LISTING_ID} step="details" />, {
      fetch: api.fetch,
    });
    await screen.findByLabelText('Brand');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Complete this step to continue.')).toBeTruthy();
    expect(screen.getByText('Enter a title.')).toBeTruthy();
    expect(screen.getByText('Choose the condition.')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    // Steps after the first incomplete one cannot be opened yet.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '7. Preview' }).disabled).toBe(
      true,
    );
  });

  it('asks before changing the category of a draft with details', async () => {
    const { api } = setup(makeListing({ details: { brand: 'apple' } }));
    renderWithProviders(<SellWizard listingId={LISTING_ID} step="category" />, {
      fetch: api.fetch,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Tablets' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Change the category?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change category' }));
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(`/sell/${LISTING_ID}/details`);
    });
    expect(api.callsTo('PATCH', `/v1/listings/${LISTING_ID}`)[0]?.body).toEqual({
      categoryId: OTHER_LEAF_ID,
      details: {},
    });
  });

  it('publishes a complete listing and opens "Sent for review"', async () => {
    const { api } = setup(makeCompleteListing(), {
      [`POST /v1/listings/${LISTING_ID}/publish`]: () =>
        Response.json(makeCompleteListing({ status: 'pending_review' })),
    });
    renderWithProviders(<SellWizard listingId={LISTING_ID} step="preview" />, {
      fetch: api.fetch,
    });
    expect(await screen.findByText('₹35,000')).toBeTruthy();
    expect(screen.getByText('Your lowest price (only you see this): ₹30,000')).toBeTruthy();
    expect(screen.getByText('Approximate area: Koramangala, Bengaluru')).toBeTruthy();
    // The exact location is never shown.
    expect(document.body.textContent).not.toContain('12.97');
    await screen.findByText('Apple');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(`/sell/${LISTING_ID}/published`);
    });
    expect(api.callsTo('POST', `/v1/listings/${LISTING_ID}/publish`)).toHaveLength(1);
  });

  it('maps the publish errors to the steps to fix', async () => {
    const { api } = setup(makeCompleteListing(), {
      [`POST /v1/listings/${LISTING_ID}/publish`]: () =>
        Response.json(
          {
            statusCode: 400,
            error: 'Bad Request',
            message: 'validation.invalid',
            issues: [{ path: ['photoIds', 0], message: 'validation.listing.media_not_ready' }],
          },
          { status: 400 },
        ),
    });
    renderWithProviders(<SellWizard listingId={LISTING_ID} step="preview" />, {
      fetch: api.fetch,
    });
    await screen.findByText('Apple');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    const fix = await screen.findByRole('button', { name: 'Fix: Photos' });
    expect(screen.getByText('Please fix the highlighted fields.')).toBeTruthy();
    fireEvent.click(fix);
    expect(router.push).toHaveBeenCalledWith(`/sell/${LISTING_ID}/photos`);
  });

  it('lists the missing steps on the preview of an incomplete draft', async () => {
    const { api } = setup(makeListing({ title: 'Sofa set', condition: 'good' }));
    renderWithProviders(<SellWizard listingId={LISTING_ID} step="preview" />, {
      fetch: api.fetch,
    });
    expect(await screen.findByText('Before you publish')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fix: Photos' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fix: Video' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fix: Price' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fix: Location' })).toBeTruthy();
  });

  it('shows the rejection reason and "Publish again" for a rejected listing', async () => {
    const { api } = setup(
      makeCompleteListing({ status: 'rejected', rejectionReason: 'listing.rejected.incomplete' }),
    );
    renderWithProviders(<SellWizard listingId={LISTING_ID} step="preview" />, {
      fetch: api.fetch,
    });
    expect(await screen.findByText('Your listing was not approved')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Publish again' })).toBeTruthy();
  });

  it('edits a published listing with "Save changes" (no auto-save)', async () => {
    const { api } = setup(makeCompleteListing({ status: 'active' }));
    renderWithProviders(<SellWizard listingId={LISTING_ID} step="price" />, {
      fetch: api.fetch,
    });
    expect(await screen.findByText('Edit listing')).toBeTruthy();
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' });
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Asking price (₹)'), { target: { value: '33,000' } });
    expect(screen.getByText('You have unsaved changes.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(api.callsTo('PATCH', `/v1/listings/${LISTING_ID}`)).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Changes saved.')).toBeTruthy();
    expect(api.callsTo('PATCH', `/v1/listings/${LISTING_ID}`)[0]?.body).toEqual({
      pricePaise: 3_300_000,
    });
  });

  it('keeps a hidden minimum above the price local and explains it', async () => {
    const { api } = setup(makeListing({ pricePaise: 100_000 }));
    renderWithProviders(<SellWizard listingId={LISTING_ID} step="price" />, {
      fetch: api.fetch,
    });
    fireEvent.change(await screen.findByLabelText('Lowest price you accept (optional, ₹)'), {
      target: { value: '2000' },
    });
    expect(
      await screen.findByText('Only you see this. Offers below it are declined automatically.'),
    ).toBeTruthy();
    expect(screen.getAllByText(/lowest price/i).length).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(api.callsTo('PATCH', `/v1/listings/${LISTING_ID}`)).toHaveLength(0);
  });

  it('does not allow editing a sold listing', async () => {
    const { api } = setup(makeCompleteListing({ status: 'sold' }));
    renderWithProviders(<SellWizard listingId={LISTING_ID} step="details" />, {
      fetch: api.fetch,
    });
    expect(
      await screen.findByText('This item has been sold. Sold listings cannot be edited.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit / })).toBeNull();
  });
});
