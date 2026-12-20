import type { AuthBroadcast } from '@/lib/auth/broadcast';

/** Cross-tab broadcast that does nothing (tests render one "tab"). */
export const silentBroadcast: AuthBroadcast = {
  post: () => undefined,
  listen: () => () => undefined,
  close: () => undefined,
};
