// Proves the API (Node ESM) can import every shared workspace package.
import { createApiClient } from '@bholtav/api-client';
import { ListingStatus, OrderStatus } from '@bholtav/shared-types';
import { lightTheme } from '@bholtav/ui-tokens';
import { emailSchema, indianMobileSchema, priceSchema } from '@bholtav/validation';

describe('shared workspace packages', () => {
  it('@bholtav/shared-types', () => {
    expect(ListingStatus.Reserved).toBe('reserved');
    expect(OrderStatus.Paid).toBe('paid');
  });

  it('@bholtav/validation', () => {
    expect(indianMobileSchema.parse('+91 98765-43210')).toBe('+919876543210');
    expect(emailSchema.parse('  Seller@Example.COM ')).toBe('seller@example.com');
    expect(priceSchema.parse(1_250_000)).toBe(1_250_000);
  });

  it('@bholtav/ui-tokens', () => {
    expect(lightTheme.primary).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('@bholtav/api-client', () => {
    expect(createApiClient({ baseUrl: 'http://localhost:4000' }).getConfig().baseUrl).toBe(
      'http://localhost:4000',
    );
  });
});
