// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { CATEGORY_TREE, LEAF_ID, LISTING_ID, makeListing } from '@/test-utils/listings';
import { renderWithProviders } from '@/test-utils/render';
import { SellNewScreen } from './SellNewScreen';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/sell/new',
}));

type Handler = (request: Request) => Response | Promise<Response>;

function setup(create: Handler) {
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    'GET /v1/categories': () => Response.json({ items: CATEGORY_TREE }),
    'POST /v1/listings': create,
  });
}

beforeEach(() => {
  router.replace.mockReset();
});

afterEach(cleanup);

describe('SellNewScreen', () => {
  it('creates the draft in the chosen sub-category and opens the details step', async () => {
    const api = setup(() => Response.json(makeListing(), { status: 201 }));
    renderWithProviders(<SellNewScreen />, { fetch: api.fetch });
    expect(screen.getByText(/Step 1 of 7/)).toBeTruthy();

    fireEvent.click(await screen.findByRole('button', { name: /Mobiles/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Mobile phones/ }));

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith(`/sell/${LISTING_ID}/details`);
    });
    expect(api.callsTo('POST', '/v1/listings')[0]?.body).toEqual({ categoryId: LEAF_ID });
  });

  it('explains when the seller has too many drafts', async () => {
    const api = setup(() => apiError(409, 'listing.too_many_drafts'));
    renderWithProviders(<SellNewScreen />, { fetch: api.fetch });
    fireEvent.click(await screen.findByRole('button', { name: /Mobiles/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Mobile phones/ }));

    expect(
      await screen.findByText('You have too many drafts. Publish or delete some first.'),
    ).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
