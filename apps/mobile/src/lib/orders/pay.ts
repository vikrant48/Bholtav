import * as WebBrowser from 'expo-web-browser';

/** How the in-app browser session ended. */
export type PayPageResult = 'returned' | 'closed';

/** Opens the checkout page and resolves when the buyer comes back (or closes it). */
export type OpenPayPage = (url: string, returnUrl: string) => Promise<PayPageResult>;

/** The app's link scheme (app.json `expo.scheme`); the checkout page returns to it. */
export const APP_SCHEME = 'bholtav';

/** What Secure Pay needs from the outside world (see AppServices.checkout). */
export interface CheckoutLauncher {
  /** Public website address: the checkout page lives there (`/pay/<orderId>?token=…`). */
  siteUrl: string;
  /** The app link scheme the page returns to (`<scheme>://orders/<id>`). */
  scheme: string;
  openPayPage: OpenPayPage;
}

/**
 * Secure Pay on mobile goes through the website checkout page (no native Razorpay module): it is
 * opened in an auth session browser, which closes when the page redirects to the app link
 * (`bholtav://orders/<id>`) after a verified payment. The order is fetched again either way; the
 * server (verify + webhooks) is the source of truth, never this result.
 */
export const openPayPage: OpenPayPage = async (url, returnUrl) => {
  const result = await WebBrowser.openAuthSessionAsync(url, returnUrl);
  return result.type === 'success' ? 'returned' : 'closed';
};
