import { z } from 'zod';

const envSchema = z.object({
  EXPO_PUBLIC_API_URL: z.url(),
});

/**
 * Validated public environment. Expo inlines EXPO_PUBLIC_* at bundle time, so each value
 * must be referenced literally (process.env.EXPO_PUBLIC_...).
 */
export const env = envSchema.parse({
  EXPO_PUBLIC_API_URL: process.env.EXPO_PUBLIC_API_URL,
});
