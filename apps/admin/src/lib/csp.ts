/** Request header that carries the nonce to the root layout (read with `headers()`). */
export const NONCE_HEADER = 'x-nonce';

/**
 * Builds the Content-Security-Policy for one page view. Scripts and the theme `<style>` need the
 * nonce; `style-src-attr` allows the `style` attributes of the simple CSS charts. Images may come
 * from the media CDN (any https origin; plain http only in development for MinIO).
 */
export function buildCsp(nonce: string, isDev: boolean): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    // Next.js injects CSS without a nonce in development (hot reload).
    isDev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    `img-src 'self' data: blob: https:${isDev ? ' http:' : ''}`,
    "font-src 'self'",
    `connect-src 'self'${isDev ? ' ws:' : ''}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ];
  return directives.join('; ');
}
