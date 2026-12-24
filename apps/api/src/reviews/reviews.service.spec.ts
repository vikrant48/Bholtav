import type * as DbModule from '@bholtav/db';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { enqueueReviewEvent, type OrderRow, type ReviewRow, type Tx } from '@bholtav/db';
import { ReviewErrorCode } from '@bholtav/validation';
import type { Env } from '../config/env.js';
import { IdempotencyRepository } from '../idempotency/idempotency.repository.js';
import type { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import type { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import type { ReviewRecord, ReviewsRepository } from './reviews.repository.js';
import { ReviewsService } from './reviews.service.js';

vi.mock('@bholtav/db', async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  enqueueReviewEvent: vi.fn().mockResolvedValue('event-id'),
}));
vi.mock('../common/active-user.js', () => ({ lockActiveUser: vi.fn().mockResolvedValue(true) }));

const BUYER = '0193f1a2-0000-7000-8000-000000000b01';
const SELLER = '0193f1a2-0000-7000-8000-0000000000aa';
const ORDER = '0193f1a2-0000-7000-8000-0000000000d1';
const KEY = '5b0c1d0e-1111-4222-8333-944455556666';
const DAY = 86_400_000;
const COMPLETED_AT = new Date('2026-12-20T10:00:00.000Z');
const tx = {} as unknown as Tx;

function order(overrides: Partial<OrderRow> = {}): OrderRow {
  return {
    id: ORDER,
    buyerId: BUYER,
    sellerId: SELLER,
    status: 'completed',
    completedAt: COMPLETED_AT,
    ...overrides,
  } as OrderRow;
}

function reviewRow(values: Partial<ReviewRow>): ReviewRow {
  return {
    id: '0193f1a2-0000-7000-8000-0000000000e0',
    orderId: ORDER,
    reviewerId: BUYER,
    revieweeId: SELLER,
    reviewerRole: 'buyer',
    rating: 5,
    comment: null,
    createdAt: COMPLETED_AT,
    visibleAt: null,
    hiddenAt: null,
    hiddenReason: null,
    ...values,
  };
}

interface State {
  order?: OrderRow;
  now?: Date;
  mine?: ReviewRow;
  theirs?: ReviewRow;
}

function setup(state: State = {}) {
  const inserted: ReviewRow[] = [];
  const reviews = {
    primary: { transaction: vi.fn((work: (t: Tx) => Promise<unknown>) => work(tx)) },
    lockOrder: vi.fn().mockResolvedValue(state.order ?? order()),
    clock: vi.fn().mockResolvedValue(state.now ?? new Date(COMPLETED_AT.getTime() + DAY)),
    findOfOrderBy: vi.fn((_tx: Tx, _orderId: string, reviewerId: string) =>
      Promise.resolve(reviewerId === BUYER ? state.mine : state.theirs),
    ),
    insert: vi.fn((_tx: Tx, values: Partial<ReviewRow>) => {
      const row = reviewRow({ ...values, id: '0193f1a2-0000-7000-8000-0000000000e2' });
      inserted.push(row);
      return Promise.resolve(row);
    }),
    reveal: vi.fn((_tx: Tx, _orderId: string, at: Date) =>
      Promise.resolve(
        [...inserted, ...(state.theirs === undefined ? [] : [state.theirs])].map((row) => ({
          ...row,
          visibleAt: at,
        })),
      ),
    ),
    findRecord: vi.fn((_executor: unknown, id: string) => {
      const review = inserted.find((row) => row.id === id);
      return Promise.resolve(
        review === undefined
          ? undefined
          : ({
              review,
              reviewerStatus: 'active',
              reviewerName: 'Asha',
              reviewerAvatar: null,
            } satisfies ReviewRecord),
      );
    }),
  };
  const idempotency = {
    claim: vi.fn().mockResolvedValue({ kind: 'new' }),
    complete: vi.fn().mockResolvedValue(undefined),
  };
  const service = new ReviewsService(
    reviews as unknown as ReviewsRepository,
    { reviewWindowDays: vi.fn().mockResolvedValue(14) } as unknown as MarketplaceSettingsService,
    Object.assign(new IdempotencyRepository(), idempotency),
    { consume: vi.fn().mockResolvedValue(undefined) } as unknown as RateLimiter,
    { MEDIA_PUBLIC_BASE_URL: 'http://cdn.test' } as unknown as Env,
  );
  return { service, reviews, idempotency };
}

beforeEach(() => {
  vi.mocked(enqueueReviewEvent).mockClear();
});

describe('ReviewsService.create', () => {
  it('keeps the first review hidden (double-blind) and records review.created only', async () => {
    const { service, reviews } = setup();
    const review = await service.create(BUYER, ORDER, { rating: 4, comment: 'Smooth deal' }, KEY);

    expect(review).toMatchObject({ rating: 4, comment: 'Smooth deal', reviewerRole: 'buyer' });
    expect(reviews.insert).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ reviewerId: BUYER, revieweeId: SELLER, reviewerRole: 'buyer' }),
    );
    expect(reviews.reveal).not.toHaveBeenCalled();
    expect(vi.mocked(enqueueReviewEvent).mock.calls.map((call) => call[1])).toEqual([
      'review.created',
    ]);
  });

  it('reveals both reviews when the second side rates', async () => {
    const now = new Date(COMPLETED_AT.getTime() + 2 * DAY);
    const theirs = reviewRow({
      id: '0193f1a2-0000-7000-8000-0000000000e1',
      reviewerId: SELLER,
      revieweeId: BUYER,
      reviewerRole: 'seller',
    });
    const { service, reviews } = setup({ now, theirs });
    await service.create(BUYER, ORDER, { rating: 5 }, KEY);

    expect(reviews.reveal).toHaveBeenCalledWith(tx, ORDER, now);
    expect(vi.mocked(enqueueReviewEvent).mock.calls.map((call) => call[1])).toEqual([
      'review.created',
      'review.revealed',
      'review.revealed',
    ]);
  });

  it('refuses orders that are not completed, after the window, and a second review', async () => {
    await expect(
      setup({ order: order({ status: 'awaiting_meetup', completedAt: null }) }).service.create(
        BUYER,
        ORDER,
        { rating: 5 },
        KEY,
      ),
    ).rejects.toThrow(new ConflictException(ReviewErrorCode.OrderNotCompleted));

    const late = setup({ now: new Date(COMPLETED_AT.getTime() + 14 * DAY) });
    await expect(late.service.create(BUYER, ORDER, { rating: 5 }, KEY)).rejects.toThrow(
      new ConflictException(ReviewErrorCode.WindowClosed),
    );
    expect(late.reviews.insert).not.toHaveBeenCalled();

    await expect(
      setup({ mine: reviewRow({}) }).service.create(BUYER, ORDER, { rating: 5 }, KEY),
    ).rejects.toThrow(new ConflictException(ReviewErrorCode.AlreadyReviewed));
  });

  it('refuses contact details in the public comment before touching the database', async () => {
    const { service, reviews } = setup();
    await expect(
      service.create(BUYER, ORDER, { rating: 5, comment: 'Call me on 9876543210' }, KEY),
    ).rejects.toThrow(new BadRequestException(ReviewErrorCode.ContactDetailsBlocked));
    expect(reviews.primary.transaction).not.toHaveBeenCalled();
  });
});
