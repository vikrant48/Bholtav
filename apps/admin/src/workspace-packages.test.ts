// Proves this app can import every shared workspace package (resolution through package
// "exports", ESM, and the values each package promises).
import { createApiClient } from '@bholtav/api-client';
import { ListingStatus, OfferStatus } from '@bholtav/shared-types';
import { createThemeCss, darkTheme, lightTheme } from '@bholtav/ui-tokens';
import { indianMobileSchema, priceSchema } from '@bholtav/validation';
import { describe, expect, it } from 'vitest';

describe('shared workspace packages', () => {
  it('@bholtav/shared-types', () => {
    expect(ListingStatus.Active).toBe('active');
    expect(OfferStatus.AwaitingSeller).toBe('awaiting_seller');
  });

  it('@bholtav/validation', () => {
    expect(indianMobileSchema.parse('98765 43210')).toBe('+919876543210');
    expect(priceSchema.safeParse(150).success).toBe(false);
  });

  it('@bholtav/ui-tokens', () => {
    expect(lightTheme.background).not.toBe(darkTheme.background);
    expect(createThemeCss()).toContain('--color-background');
  });

  it('@bholtav/api-client', () => {
    const client = createApiClient({ baseUrl: 'http://localhost:4000' });
    expect(client.getConfig().baseUrl).toBe('http://localhost:4000');
  });
});
