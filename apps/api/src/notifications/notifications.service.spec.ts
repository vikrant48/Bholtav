import type { Notification as NotificationRow } from '@bholtav/db';
import type { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { timeKeysetCursor } from '../common/keyset.js';
import type { NotificationsRepository } from './notifications.repository.js';
import type { NotificationSettingsService } from './notification-settings.service.js';
import { NotificationsService, toNotification } from './notifications.service.js';

const USER = '0193f1a2-0000-7000-8000-000000000b01';
const SEARCH = '0193f1a2-0000-7000-8000-000000000c01';
const LISTING = '0193f1a2-0000-7000-8000-000000000001';

function row(overrides: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id: '0193f1a2-0000-7000-8000-000000000d01',
    userId: USER,
    type: 'saved_search.new_matches',
    data: {
      savedSearchId: SEARCH,
      savedSearchName: 'Phones',
      count: 2,
      listingIds: [LISTING],
      firstListingTitle: 'Pixel 7',
    },
    readAt: null,
    createdAt: new Date('2026-12-20T10:00:00.000Z'),
    ...overrides,
  };
}

describe('toNotification', () => {
  it('maps a valid alert', () => {
    expect(toNotification(row())).toEqual({
      id: '0193f1a2-0000-7000-8000-000000000d01',
      type: 'saved_search.new_matches',
      data: {
        savedSearchId: SEARCH,
        savedSearchName: 'Phones',
        count: 2,
        listingIds: [LISTING],
        firstListingTitle: 'Pixel 7',
      },
      readAt: null,
      createdAt: '2026-12-20T10:00:00.000Z',
    });
  });

  it('drops an alert whose data does not match its type', () => {
    expect(toNotification(row({ type: 'favorite.price_drop' }))).toBeUndefined();
  });
});

describe('NotificationsService', () => {
  function setup(rows: NotificationRow[]) {
    const repository = {
      page: vi.fn().mockResolvedValue(
        rows.map((item, index) => ({
          row: item,
          createdAtExact: `2026-12-20T10:00:0${String(index)}.000000Z`,
        })),
      ),
      unreadCount: vi.fn().mockResolvedValue(4),
      markRead: vi.fn().mockResolvedValue(undefined),
    };
    const limiter = { consume: vi.fn().mockResolvedValue(undefined) };
    const service = new NotificationsService(
      repository as unknown as NotificationsRepository,
      limiter as unknown as RateLimiter,
      {} as unknown as NotificationSettingsService,
    );
    return { service, repository, limiter };
  }

  it('pages with a cursor and leaves out invalid alerts', async () => {
    const valid = row();
    const invalid = row({ id: '0193f1a2-0000-7000-8000-000000000d02', data: {} });
    const extra = row({ id: '0193f1a2-0000-7000-8000-000000000d03' });
    const { service, repository } = setup([valid, invalid, extra]);
    const page = await service.list(USER, { limit: 2 });
    expect(repository.page).toHaveBeenCalledWith(USER, null, 3);
    expect(page.items.map((item) => item.id)).toEqual([valid.id]);
    expect(page.unreadCount).toBe(4);
    expect(page.nextCursor).not.toBeNull();
    expect(timeKeysetCursor.decode(page.nextCursor ?? '')).toEqual({
      t: '2026-12-20T10:00:01.000000Z',
      id: invalid.id,
    });
  });

  it('rejects a malformed cursor', async () => {
    const { service } = setup([]);
    await expect(service.list(USER, { cursor: 'bad', limit: 20 })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('marks the given alerts or all of them, rate limited', async () => {
    const { service, repository, limiter } = setup([]);
    await service.markRead(USER, { ids: [SEARCH] });
    expect(repository.markRead).toHaveBeenLastCalledWith(USER, [SEARCH]);
    await service.markRead(USER, { all: true });
    expect(repository.markRead).toHaveBeenLastCalledWith(USER, undefined);
    expect(limiter.consume).toHaveBeenCalledTimes(2);
  });
});
