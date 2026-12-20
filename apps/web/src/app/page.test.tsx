import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/lib/auth/AuthProvider';
import { I18nProvider } from '@/lib/i18n/I18nProvider';
import { createWebSessionManager } from '@/lib/session/manager';
import { BASE_URL } from '@/test-utils/fake-api';
import { silentBroadcast } from '@/test-utils/broadcast';
import HomePage from './page';

function renderHome(language: 'en' | 'hi') {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const manager = createWebSessionManager({ baseUrl: BASE_URL, fetch });
  const html = renderToStaticMarkup(
    <I18nProvider initialLanguage={language} initialSaved={false}>
      <AuthProvider manager={manager} broadcast={silentBroadcast}>
        <HomePage />
      </AuthProvider>
    </I18nProvider>,
  );
  return { html, fetch };
}

describe('HomePage', () => {
  it('renders the Bholtav heading and tagline on the server', () => {
    const { html, fetch } = renderHome('en');
    expect(html).toContain('<h1');
    expect(html).toContain('Bholtav');
    expect(html).toContain('Buy and sell used things near you.');
    // Server rendering never calls the API (the session is restored in the browser).
    expect(fetch).not.toHaveBeenCalled();
  });

  it('renders in Hindi', () => {
    expect(renderHome('hi').html).toContain('अपने आस-पास पुराना सामान खरीदें');
  });
});
