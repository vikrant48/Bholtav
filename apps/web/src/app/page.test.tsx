import type { HomeFeed } from '@bholtav/validation';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/lib/auth/AuthProvider';
import { I18nProvider } from '@/lib/i18n/I18nProvider';
import { createWebSessionManager } from '@/lib/session/manager';
import { BASE_URL } from '@/test-utils/fake-api';
import { silentBroadcast } from '@/test-utils/broadcast';
import { CATEGORY_TREE } from '@/test-utils/listings';
import { makeCard } from '@/test-utils/search';
import { HomeScreen } from '@/screens/HomeScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
}));

const FEED: HomeFeed = {
  location: null,
  sections: [
    { id: 'near_you', items: [] },
    { id: 'recommended', items: [makeCard({ title: 'Wooden study table' })] },
    { id: 'new', items: [] },
  ],
};

function renderHome(language: 'en' | 'hi', feed: HomeFeed | null = FEED) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const manager = createWebSessionManager({ baseUrl: BASE_URL, fetch });
  const html = renderToStaticMarkup(
    <I18nProvider initialLanguage={language} initialSaved={false}>
      <AuthProvider manager={manager} broadcast={silentBroadcast}>
        <HomeScreen initialFeed={feed} categories={CATEGORY_TREE} location={null} />
      </AuthProvider>
    </I18nProvider>,
  );
  return { html, fetch };
}

describe('HomePage', () => {
  it('renders the heading, search, categories, feed and cities on the server', () => {
    const { html, fetch } = renderHome('en');
    expect(html).toContain('<h1');
    expect(html).toContain('Bholtav');
    expect(html).toContain('Buy and sell used things near you.');
    expect(html).toContain('role="search"');
    expect(html).toContain('href="/c/mobiles"');
    expect(html).toContain('Recommended for you');
    expect(html).toContain('Wooden study table');
    // Empty sections are left out.
    expect(html).not.toContain('Just listed');
    expect(html).toContain('href="/city/mumbai"');
    // Server rendering never calls the API (the session is restored in the browser).
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows skeletons when the server could not load the feed', () => {
    expect(renderHome('en', null).html).toContain('data-testid="listing-skeletons"');
  });

  it('renders in Hindi', () => {
    const { html } = renderHome('hi');
    expect(html).toContain('अपने आस-पास पुराना सामान खरीदें');
    expect(html).toContain('आपके लिए सुझाव');
  });
});
