import type { NotificationDispatcher } from '../notifications/notification-dispatcher.service.js';
import type { ClaimedMatch } from './alert-data.js';
import type {
  AlertsRepository,
  DueSavedSearchAlert,
  LockedSavedSearch,
} from './alerts.repository.js';
import type { SavedSearchAlertScheduler } from './saved-search-alert-scheduler.js';
import { SavedSearchAlertsService } from './saved-search-alerts.service.js';
import type { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';

const SEARCH_ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f72';
const LISTING_A = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f73';
const LISTING_B = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f74';
const settings = {
  timings: () =>
    Promise.resolve({
      listingActiveDays: 30,
      savedSearchAlertWindowMinutes: 60,
      priceDropAlertMinIntervalHours: 24,
    }),
} as unknown as MarketplaceSettingsService;

function search(overrides: Partial<LockedSavedSearch> = {}): LockedSavedSearch {
  return {
    id: SEARCH_ID,
    userId: 'u1',
    name: 'Sofas in Mumbai',
    alertsEnabled: true,
    windowDelayMs: 0,
    ...overrides,
  };
}

function setup(
  options: {
    locked?: LockedSavedSearch | undefined;
    available?: boolean;
    matches?: ClaimedMatch[];
    pending?: DueSavedSearchAlert[][];
  } = {},
) {
  const tx = { tx: true };
  let page = 0;
  const repository = {
    primary: { transaction: vi.fn(<T>(work: (t: unknown) => Promise<T>) => work(tx)) },
    lockSavedSearch: vi.fn().mockResolvedValue('locked' in options ? options.locked : search()),
    dismissPendingMatches: vi.fn().mockResolvedValue(1),
    hasAvailablePendingMatches: vi.fn().mockResolvedValue(options.available ?? true),
    claimAvailablePendingMatches: vi.fn().mockResolvedValue(options.matches ?? []),
    insertNotifications: vi.fn().mockResolvedValue([]),
    markAlerted: vi.fn().mockResolvedValue(undefined),
    searchesWithPendingMatches: vi.fn(() => Promise.resolve(options.pending?.[page++] ?? [])),
  };
  const scheduler = { schedule: vi.fn().mockResolvedValue(undefined) };
  const service = new SavedSearchAlertsService(
    settings,
    repository as unknown as AlertsRepository,
    scheduler as unknown as SavedSearchAlertScheduler,
    { notifySaved: vi.fn().mockResolvedValue(undefined) } as unknown as NotificationDispatcher,
  );
  return { tx, repository, scheduler, service };
}

describe('SavedSearchAlertsService.send', () => {
  it('stops when the saved search was deleted', async () => {
    const { repository, service } = setup({ locked: undefined });
    expect(await service.send(SEARCH_ID)).toEqual({
      outcome: 'skipped',
      reason: 'saved search deleted',
      dismissed: 0,
    });
    expect(repository.insertNotifications).not.toHaveBeenCalled();
  });

  it('dismisses everything collected while alerts are off', async () => {
    const { tx, repository, service } = setup({ locked: search({ alertsEnabled: false }) });
    expect(await service.send(SEARCH_ID)).toEqual({
      outcome: 'skipped',
      reason: 'alerts off',
      dismissed: 1,
    });
    expect(repository.dismissPendingMatches).toHaveBeenCalledWith(tx, SEARCH_ID, 'all');
    expect(repository.insertNotifications).not.toHaveBeenCalled();
  });

  it('stops when no pending match can still be shown', async () => {
    const { tx, repository, service } = setup({ available: false });
    expect(await service.send(SEARCH_ID)).toMatchObject({ outcome: 'skipped' });
    expect(repository.dismissPendingMatches).toHaveBeenCalledWith(tx, SEARCH_ID, 'unavailable');
    expect(repository.claimAvailablePendingMatches).not.toHaveBeenCalled();
  });

  it('re-schedules itself for the end of the alert window', async () => {
    const { repository, scheduler, service } = setup({
      locked: search({ windowDelayMs: 600_000 }),
    });
    expect(await service.send(SEARCH_ID)).toEqual({ outcome: 'rescheduled', delayMs: 600_000 });
    expect(scheduler.schedule).toHaveBeenCalledWith(SEARCH_ID, 600_000);
    expect(repository.claimAvailablePendingMatches).not.toHaveBeenCalled();
    expect(repository.markAlerted).not.toHaveBeenCalled();
  });

  it('writes one alert for all new matches and starts the window', async () => {
    const { tx, repository, scheduler, service } = setup({
      matches: [
        { listingId: LISTING_A, title: 'Old sofa', matchedAt: new Date('2026-12-21T10:00:00Z') },
        { listingId: LISTING_B, title: 'New sofa', matchedAt: new Date('2026-12-21T10:05:00Z') },
      ],
    });

    expect(await service.send(SEARCH_ID)).toEqual({ outcome: 'alerted', count: 2 });

    expect(repository.insertNotifications).toHaveBeenCalledWith(tx, [
      {
        userId: 'u1',
        type: 'saved_search.new_matches',
        data: {
          savedSearchId: SEARCH_ID,
          savedSearchName: 'Sofas in Mumbai',
          count: 2,
          listingIds: [LISTING_B, LISTING_A],
          firstListingTitle: 'New sofa',
        },
      },
    ]);
    expect(repository.markAlerted).toHaveBeenCalledWith(tx, SEARCH_ID);
    expect(scheduler.schedule).not.toHaveBeenCalled();
  });
});

describe('SavedSearchAlertsService.sweep', () => {
  it('schedules every saved search with pending matches, page by page', async () => {
    const full = Array.from({ length: 1_000 }, (_, i) => ({
      savedSearchId: `s${String(i).padStart(4, '0')}`,
      delayMs: 0,
    }));
    const { repository, scheduler, service } = setup({
      pending: [full, [{ savedSearchId: 's9999', delayMs: 5_000 }]],
    });

    expect(await service.sweep()).toBe(1_001);

    expect(repository.searchesWithPendingMatches).toHaveBeenNthCalledWith(1, null, 1_000, 60);
    expect(repository.searchesWithPendingMatches).toHaveBeenNthCalledWith(2, 's0999', 1_000, 60);
    expect(scheduler.schedule).toHaveBeenCalledWith('s9999', 5_000);
    expect(scheduler.schedule).toHaveBeenCalledTimes(1_001);
  });
});
