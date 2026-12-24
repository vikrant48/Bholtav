// Test helper: renders a screen inside the real providers, wired to a fake API.
import type { SupportedLanguage } from '@bholtav/validation';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { vi } from 'vitest';
import { AuthProvider, useAuth, type AuthContextValue } from '@/lib/auth/AuthProvider';
import { ChatRealtimeProvider } from '@/lib/chat/ChatRealtimeProvider';
import type { ChatSocketFactory } from '@/lib/chat/realtime';
import { I18nProvider } from '@/lib/i18n/I18nProvider';
import { createWebSessionManager } from '@/lib/session/manager';
import { ThemeProvider } from '@/lib/theme';
import { silentBroadcast } from './broadcast';
import { BASE_URL } from './fake-api';

export interface RenderOptions {
  fetch: typeof globalThis.fetch;
  language?: SupportedLanguage;
  onLanguageChange?: (language: SupportedLanguage) => void;
  /** Adds the realtime chat connection with these fake sockets (see test-utils/chat.ts). */
  realtime?: ChatSocketFactory;
}

export interface RenderWithProvidersResult extends RenderResult {
  /** Latest auth context value (status, notice, …). */
  auth: () => AuthContextValue;
}

export function renderWithProviders(
  ui: ReactElement,
  options: RenderOptions,
): RenderWithProvidersResult {
  const manager = createWebSessionManager({ baseUrl: BASE_URL, fetch: options.fetch });
  let latest: AuthContextValue | null = null;
  function Probe() {
    latest = useAuth();
    return null;
  }
  const result = render(
    <I18nProvider
      initialLanguage={options.language ?? 'en'}
      initialSaved={false}
      onLanguageChange={options.onLanguageChange ?? vi.fn()}
    >
      <ThemeProvider initialPreference="system">
        <AuthProvider manager={manager} broadcast={silentBroadcast}>
          <Probe />
          {options.realtime === undefined ? (
            ui
          ) : (
            <ChatRealtimeProvider url="http://realtime.test" createSocket={options.realtime}>
              {ui}
            </ChatRealtimeProvider>
          )}
        </AuthProvider>
      </ThemeProvider>
    </I18nProvider>,
  );
  return {
    ...result,
    auth: () => {
      if (latest === null) throw new Error('AuthProvider not rendered');
      return latest;
    },
  };
}
