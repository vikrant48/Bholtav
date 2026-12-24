import type { Database, MarketplaceSettingsRow } from '@bholtav/db';
import {
  MarketplaceSettingsService,
  SETTINGS_CACHE_MS,
  toMarketplaceSettings,
} from './marketplace-settings.service.js';

const ROW: MarketplaceSettingsRow = {
  id: 1,
  minOfferPercent: 40,
  maxBuyerProposals: 3,
  offerExpiryHours: 24,
  reservationHours: 24,
  negotiationCooldownHours: 6,
  maxNegotiationsPerWindow: 2,
  negotiationWindowDays: 7,
  escrowAutoReleaseHours: 48,
  buyerProtectionFeeBps: 200,
  handoverDays: 7,
  meetupConfirmHours: 72,
  meetupDays: 7,
  reviewWindowDays: 14,
  listingActiveDays: 30,
  listingRenewWindowDays: 3,
  savedSearchAlertWindowMinutes: 60,
  priceDropAlertMinIntervalHours: 24,
  updatedAt: new Date('2026-12-23T00:00:00.000Z'),
};

function setup(rows: MarketplaceSettingsRow[][]) {
  const where = vi.fn(() => Promise.resolve(rows.shift() ?? []));
  const database = { primary: { select: () => ({ from: () => ({ where }) }) } };
  return {
    service: new MarketplaceSettingsService(database as unknown as Database),
    where,
  };
}

describe('MarketplaceSettingsService', () => {
  it('maps the bargaining numbers only (fees stay on the server)', () => {
    const settings = toMarketplaceSettings(ROW);
    expect(settings).toEqual({
      minOfferPercent: 40,
      maxBuyerProposals: 3,
      offerExpiryHours: 24,
      reservationHours: 24,
      negotiationCooldownHours: 6,
      maxNegotiationsPerWindow: 2,
      negotiationWindowDays: 7,
    });
  });

  it('reads the row once per cache period', async () => {
    const { service, where } = setup([[ROW], [{ ...ROW, maxBuyerProposals: 5 }]]);
    expect((await service.get(0)).maxBuyerProposals).toBe(3);
    expect((await service.get(SETTINGS_CACHE_MS - 1)).maxBuyerProposals).toBe(3);
    expect(where).toHaveBeenCalledTimes(1);
    // An admin change (Step 20) is seen within the cache period.
    expect((await service.get(SETTINGS_CACHE_MS)).maxBuyerProposals).toBe(5);
    expect(where).toHaveBeenCalledTimes(2);
  });

  it('fails loudly when the row is missing', async () => {
    const { service } = setup([[]]);
    await expect(service.get(0)).rejects.toThrow(/marketplace_settings/);
  });
});
