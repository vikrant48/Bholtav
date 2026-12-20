import { describe, expect, it, jest } from '@jest/globals';
import { createApiClient } from '@bholtav/api-client';
import type { HealthResponse } from '@bholtav/shared-types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import { HomeScreen } from './home-screen';

function renderWithQueryClient(ui: React.ReactElement) {
  // gcTime: Infinity stops TanStack Query from leaving cache-cleanup timers running after the test.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

/** fetch has two overloads; a mock can only take one signature that covers both. */
type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const healthy: HealthResponse = {
  status: 'ok',
  service: 'api',
  version: '0.0.0-dev',
  uptimeSeconds: 1,
  timestamp: '2026-12-20T00:00:00.000Z',
  checks: {},
};

describe('HomeScreen', () => {
  it('shows the app name and a healthy API', async () => {
    const fetch = jest.fn<FetchFn>().mockResolvedValue(Response.json(healthy));

    await renderWithQueryClient(
      <HomeScreen client={createApiClient({ baseUrl: 'http://api.test', fetch })} />,
    );

    expect(screen.getByText('Bholtav')).toBeTruthy();
    expect(await screen.findByText('API: ok')).toBeTruthy();
    const request = fetch.mock.calls[0]?.[0];
    expect(request instanceof Request ? request.url : request).toBe('http://api.test/v1/health');
  });

  it('shows when the API cannot be reached', async () => {
    const fetch = jest.fn<FetchFn>().mockRejectedValue(new TypeError('Network request failed'));

    await renderWithQueryClient(
      <HomeScreen client={createApiClient({ baseUrl: 'http://api.test', fetch })} />,
    );

    expect(await screen.findByText('API: unreachable')).toBeTruthy();
  });
});
