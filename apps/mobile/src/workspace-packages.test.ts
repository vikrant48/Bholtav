// Proves the mobile app (Metro/Babel, via jest-expo) can import every shared workspace package.
import { describe, expect, it } from '@jest/globals';
import { createApiClient } from '@bholtav/api-client';
import { healthGetHealthOptions } from '@bholtav/api-client/react-query';
import { ItemCondition, LISTING_STATUSES, UserRole } from '@bholtav/shared-types';
import {
  darkTheme,
  lightTheme,
  nativeWindInlineRem,
  tailwindThemeExtension,
} from '@bholtav/ui-tokens';
import { coordinatesSchema, formatInr, indianMobileSchema, priceSchema } from '@bholtav/validation';

describe('shared workspace packages', () => {
  it('@bholtav/shared-types', () => {
    expect(UserRole.Admin).toBe('admin');
    expect(ItemCondition.LikeNew).toBe('like_new');
    expect(LISTING_STATUSES).toContain('reserved');
  });

  it('@bholtav/validation', () => {
    expect(indianMobileSchema.parse('09876543210')).toBe('+919876543210');
    expect(priceSchema.safeParse(150).success).toBe(false);
    expect(coordinatesSchema.safeParse({ lat: 28.6139, lng: 77.209 }).success).toBe(true);
    expect(formatInr(1_250_000)).toContain('12,500');
  });

  it('@bholtav/ui-tokens', () => {
    expect(lightTheme.background).not.toBe(darkTheme.background);
    expect(tailwindThemeExtension.colors).toHaveProperty('background');
    expect(nativeWindInlineRem).toBe(16);
  });

  it('@bholtav/api-client', () => {
    const client = createApiClient({ baseUrl: 'http://10.0.2.2:4000' });
    expect(client.getConfig().baseUrl).toBe('http://10.0.2.2:4000');
    expect(healthGetHealthOptions({ client }).queryKey).toBeDefined();
  });
});

describe('single instances', () => {
  // Metro and Jest resolve a workspace package's imports from its real path
  // (packages/api-client). If that resolved to a different @tanstack/react-query than the app's,
  // the bundle would carry two copies with separate QueryClient contexts ("No QueryClient set").
  // Fix: keep packages/api-client's devDependency `react` equal to this app's `react` version.
  it('@bholtav/api-client uses the same @tanstack/react-query as the app', () => {
    // Jest runs tests in Node, where require has resolve(); the React Native typings omit it.
    const nodeRequire = require as unknown as {
      resolve(id: string, options?: { paths?: string[] }): string;
    };
    const fromApp = nodeRequire.resolve('@tanstack/react-query');
    const fromApiClient = nodeRequire.resolve('@tanstack/react-query', {
      paths: [nodeRequire.resolve('@bholtav/api-client')],
    });
    expect(fromApiClient).toBe(fromApp);
  });
});
