import { ChatOutboxEvent, type OutboxEventMessage, OfferOutboxEvent } from '@bholtav/db';
import { isOfferEventJob } from './offers.processor.js';

function job(name: string, aggregateType: string) {
  const data: OutboxEventMessage = {
    id: 'event',
    eventType: name,
    aggregateType,
    aggregateId: 'negotiation',
    payload: {},
    occurredAt: new Date().toISOString(),
  };
  return { name, data };
}

describe('isOfferEventJob', () => {
  it('accepts every offer event about a negotiation', () => {
    for (const type of Object.values(OfferOutboxEvent)) {
      expect(isOfferEventJob(job(type, 'negotiation')), type).toBe(true);
    }
  });

  it('refuses other events (a bug: the job fails loudly)', () => {
    expect(isOfferEventJob(job(ChatOutboxEvent.MessageCreated, 'conversation'))).toBe(false);
    expect(isOfferEventJob(job(OfferOutboxEvent.OfferAccepted, 'listing'))).toBe(false);
  });
});
