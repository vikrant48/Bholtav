import { AuthSessionManager } from '@bholtav/api-client';
import { env } from '@/lib/env';
import { createRefreshTokenStore } from '@/lib/refresh-token-store';
import { secureStorage } from '@/lib/secure-storage';

/**
 * The app's single session manager. It keeps the refresh token in expo-secure-store and the
 * access token in memory, refreshes before expiry and retries once on a 401.
 */
export const sessionManager = new AuthSessionManager({
  baseUrl: env.EXPO_PUBLIC_API_URL,
  refreshTokens: createRefreshTokenStore(secureStorage),
});

/**
 * The client for every API call (generated from the API's OpenAPI document, packages/api-client).
 * Pass it to SDK functions and query options as `{ client }`.
 */
export const apiClient = sessionManager.client;
