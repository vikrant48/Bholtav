import type * as DbModule from '@bholtav/db';
import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  enqueueListingEvent,
  enqueueModerationEvent,
  type Listing,
  type ModerationCaseRow,
  type OrderRow,
  type Tx,
} from '@bholtav/db';
import { DEFAULT_MODERATION_SETTINGS, ReportErrorCode } from '@bholtav/validation';
import { lockActiveUser } from '../common/active-user.js';
import type { ListingsCache } from '../listings/listings.cache.js';
import { findOpenOrderOfListing } from '../orders/order-records.js';
import type { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import type { ModerationCasesRepository } from './moderation-cases.repository.js';
import type { ModerationSettingsService } from './moderation-settings.service.js';
import { ReportsService } from './reports.service.js';

vi.mock('@bholtav/db', async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  enqueueListingEvent: vi.fn().mockResolvedValue('event-id'),
  enqueueModerationEvent: vi.fn().mockResolvedValue('event-id'),
}));
vi.mock('../common/active-user.js', () => ({ lockActiveUser: vi.fn() }));
vi.mock('../orders/order-records.js', () => ({ findOpenOrderOfListing: vi.fn() }));

const REPORTER = '0193f1a2-0000-7000-8000-000000000b01';
const SELLER = '0193f1a2-0000-7000-8000-0000000000aa';
const LISTING = '0193f1a2-0000-7000-8000-000000000001';
const CASE = '0193f1a2-0000-7000-8000-0000000000c1';
const REPORT = '0193f1a2-0000-7000-8000-0000000000d1';
const tx = {} as unknown as Tx;

const caseRow = { id: CASE, kind: 'listing_reports', reasons: [] } as unknown as ModerationCaseRow;

function setup(
  state: {
    status?: Listing['status'];
    reporters?: number;
    reserved?: boolean;
    alreadyReported?: boolean;
  } = {},
) {
  const listing = { id: LISTING, sellerId: SELLER, status: state.status ?? 'active' } as Listing;
  const repository = {
    primary: { transaction: (run: (t: Tx) => Promise<unknown>) => run(tx) },
    lockListing: vi.fn().mockResolvedValue(listing),
    hasOpenReport: vi.fn().mockResolvedValue(state.alreadyReported ?? false),
    openCase: vi.fn().mockResolvedValue({ row: caseRow, created: false }),
    insertReport: vi.fn().mockResolvedValue({ id: REPORT }),
    distinctOpenReporters: vi.fn().mockResolvedValue(state.reporters ?? 1),
    hasActiveReservation: vi.fn().mockResolvedValue(state.reserved ?? false),
    updateListing: vi.fn((_tx: Tx, id: string, change: Partial<Listing>) =>
      Promise.resolve({ ...listing, id, ...change }),
    ),
  };
  const settings = {
    inTransaction: vi.fn().mockResolvedValue(DEFAULT_MODERATION_SETTINGS),
  };
  const listingsCache = { invalidate: vi.fn().mockResolvedValue(undefined) };
  const limiter = { consume: vi.fn().mockResolvedValue(undefined) };
  const service = new ReportsService(
    repository as unknown as ModerationCasesRepository,
    settings as unknown as ModerationSettingsService,
    listingsCache as unknown as ListingsCache,
    limiter as unknown as RateLimiter,
  );
  return { service, repository, listingsCache, limiter };
}

const listingReport = {
  targetType: 'listing' as const,
  listingId: LISTING,
  reason: 'scam' as const,
};

beforeEach(() => {
  vi.mocked(lockActiveUser).mockResolvedValue(true);
  vi.mocked(findOpenOrderOfListing).mockResolvedValue(undefined);
  vi.mocked(enqueueListingEvent).mockClear();
  vi.mocked(enqueueModerationEvent).mockClear();
});

describe('ReportsService.create (listing reports)', () => {
  it('files the report on the listing’s case and keeps the listing live below the threshold', async () => {
    const { service, repository, listingsCache, limiter } = setup({ reporters: 2 });
    expect(await service.create(REPORTER, listingReport)).toEqual({ id: REPORT });
    expect(limiter.consume).toHaveBeenCalledWith('user:report-create', REPORTER, expect.anything());
    expect(repository.openCase).toHaveBeenCalledWith(
      tx,
      { kind: 'listing_reports', listingId: LISTING },
      { code: 'reported' },
    );
    expect(repository.insertReport).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ reportedUserId: SELLER, caseId: CASE, description: null }),
    );
    expect(repository.updateListing).not.toHaveBeenCalled();
    expect(listingsCache.invalidate).not.toHaveBeenCalled();
    expect(enqueueModerationEvent).toHaveBeenCalledWith(
      tx,
      'report.created',
      expect.objectContaining({ reportId: REPORT, caseId: CASE }),
    );
  });

  it('hides an active listing at the threshold of different reporters', async () => {
    const { service, repository, listingsCache } = setup({
      reporters: DEFAULT_MODERATION_SETTINGS.reportAutoHideThreshold,
    });
    await service.create(REPORTER, listingReport);
    expect(repository.updateListing).toHaveBeenCalledWith(tx, LISTING, {
      status: 'pending_review',
      rejectionReason: 'moderation.reported',
    });
    // Search drops it through the listing event; the case is announced as opened.
    expect(enqueueListingEvent).toHaveBeenCalledWith(
      tx,
      'listing.updated',
      expect.objectContaining({ status: 'pending_review' }),
      'active',
      expect.objectContaining({ fields: ['status'] }),
    );
    expect(enqueueModerationEvent).toHaveBeenCalledWith(
      tx,
      'moderation.case_opened',
      expect.objectContaining({ caseId: CASE, listingId: LISTING }),
    );
    expect(listingsCache.invalidate).toHaveBeenCalledWith(LISTING);
  });

  it.each([
    ['reserved', { status: 'reserved' as const }],
    ['active with an active reservation', { reserved: true }],
  ])('only queues a listing that is %s (never hidden mid-deal)', async (_name, state) => {
    const { service, repository } = setup({ reporters: 5, ...state });
    await service.create(REPORTER, listingReport);
    expect(repository.insertReport).toHaveBeenCalled();
    expect(repository.updateListing).not.toHaveBeenCalled();
  });

  it('does not hide a listing with an open order', async () => {
    vi.mocked(findOpenOrderOfListing).mockResolvedValue({ id: 'order' } as unknown as OrderRow);
    const { service, repository } = setup({ reporters: 5 });
    await service.create(REPORTER, listingReport);
    expect(repository.updateListing).not.toHaveBeenCalled();
  });

  it('refuses the seller’s own listing and a second open report', async () => {
    await expect(setup().service.create(SELLER, listingReport)).rejects.toEqual(
      new BadRequestException(ReportErrorCode.CannotReportSelf),
    );
    const { service, repository } = setup({ alreadyReported: true });
    await expect(service.create(REPORTER, listingReport)).rejects.toEqual(
      new ConflictException(ReportErrorCode.AlreadyReported),
    );
    expect(repository.insertReport).not.toHaveBeenCalled();
  });
});
