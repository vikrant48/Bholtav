import { createApiClient } from '@bholtav/api-client';
import { env } from '@/lib/env';

/**
 * The app's single API client, generated from the API's OpenAPI document
 * (packages/api-client). Pass it to SDK functions and query options as `{ client }`.
 */
export const apiClient = createApiClient({ baseUrl: env.EXPO_PUBLIC_API_URL });
