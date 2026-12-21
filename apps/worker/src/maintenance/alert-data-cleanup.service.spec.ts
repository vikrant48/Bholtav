import { RECENTLY_VIEWED_RETENTION_DAYS } from '@bholtav/validation';
import type { Env } from '../config/env.js';
import { AlertDataCleanupService } from './alert-data-cleanup.service.js';
import type { MaintenanceRepository } from './maintenance.repository.js';

const env = { CLEANUP_BATCH_SIZE: 100, SAVED_SEARCH_MATCH_RETENTION_DAYS: 30 } as Env;

describe('AlertDataCleanupService', () => {
  it('deletes in batches until a short batch', async () => {
    const repository = {
      deleteOldRecentlyViewed: vi
        .fn()
        .mockResolvedValueOnce(100)
        .mockResolvedValueOnce(100)
        .mockResolvedValueOnce(7),
      deleteOldSavedSearchMatches: vi.fn().mockResolvedValueOnce(0),
    };
    const service = new AlertDataCleanupService(
      env,
      repository as unknown as MaintenanceRepository,
    );

    expect(await service.run()).toEqual({ recentlyViewed: 207, savedSearchMatches: 0 });
    expect(repository.deleteOldRecentlyViewed).toHaveBeenCalledTimes(3);
    expect(repository.deleteOldRecentlyViewed).toHaveBeenCalledWith(
      RECENTLY_VIEWED_RETENTION_DAYS,
      100,
    );
    expect(repository.deleteOldSavedSearchMatches).toHaveBeenCalledWith(30, 100);
  });

  it('stops after a bounded number of batches per run', async () => {
    const repository = {
      deleteOldRecentlyViewed: vi.fn().mockResolvedValue(0),
      deleteOldSavedSearchMatches: vi.fn().mockResolvedValue(100),
    };
    const service = new AlertDataCleanupService(
      env,
      repository as unknown as MaintenanceRepository,
    );

    expect((await service.run()).savedSearchMatches).toBe(200 * 100);
    expect(repository.deleteOldSavedSearchMatches).toHaveBeenCalledTimes(200);
  });
});
