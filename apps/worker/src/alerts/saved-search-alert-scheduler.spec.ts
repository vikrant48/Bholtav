import type { QueueService } from '../queue/queue.service.js';
import { SAVED_SEARCH_ALERTS_QUEUE, SEND_SAVED_SEARCH_ALERT_JOB } from './alert-queues.js';
import {
  SavedSearchAlertScheduler,
  savedSearchAlertJobOptions,
} from './saved-search-alert-scheduler.js';

describe('savedSearchAlertJobOptions', () => {
  it('deduplicates per saved search and keeps a job added while one runs', () => {
    expect(savedSearchAlertJobOptions('s1', 1_500.2)).toEqual({
      delay: 1_501,
      deduplication: { id: 'saved-search-alert:s1', keepLastIfActive: true },
    });
  });

  it('never uses a negative delay', () => {
    expect(savedSearchAlertJobOptions('s1', -5).delay).toBe(0);
  });
});

describe('SavedSearchAlertScheduler', () => {
  it('adds the alert job to the alerts queue', async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    const queue = vi.fn().mockReturnValue({ add });
    const scheduler = new SavedSearchAlertScheduler({ queue } as unknown as QueueService);

    await scheduler.schedule('s1', 0);

    expect(queue).toHaveBeenCalledWith(SAVED_SEARCH_ALERTS_QUEUE);
    expect(add).toHaveBeenCalledWith(
      SEND_SAVED_SEARCH_ALERT_JOB,
      { savedSearchId: 's1' },
      savedSearchAlertJobOptions('s1', 0),
    );
  });
});
