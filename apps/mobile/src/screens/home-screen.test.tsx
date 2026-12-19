import { afterEach, describe, expect, it, jest } from '@jest/globals';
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

describe('HomeScreen', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows the app name and a healthy API', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ status: 'ok', version: '0.0.0-dev' }));

    await renderWithQueryClient(<HomeScreen apiUrl="http://api.test" />);

    expect(screen.getByText('Bholtav')).toBeTruthy();
    expect(await screen.findByText('API: ok')).toBeTruthy();
    expect(globalThis.fetch).toHaveBeenCalledWith('http://api.test/v1/health', expect.anything());
  });

  it('shows when the API cannot be reached', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Network request failed'));

    await renderWithQueryClient(<HomeScreen apiUrl="http://api.test" />);

    expect(await screen.findByText('API: unreachable')).toBeTruthy();
  });
});
