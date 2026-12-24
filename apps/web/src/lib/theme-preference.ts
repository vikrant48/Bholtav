/** Settings → Theme: follow the device, or always light / dark. Shared by server and client. */
export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

/** Cookie with the chosen theme (read by the server to render the right colours at once). */
export const THEME_COOKIE = 'bholtav_theme';
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

function isThemePreference(value: string | undefined): value is ThemePreference {
  return value !== undefined && (THEME_PREFERENCES as readonly string[]).includes(value);
}

/** The saved choice; the device setting when nothing (or something unknown) is saved. */
export function parseThemePreference(value: string | undefined): ThemePreference {
  return isThemePreference(value) ? value : 'system';
}

/**
 * `<html data-theme>`: forces light or dark (see @bholtav/ui-tokens createThemeCss); none follows
 * the device.
 */
export function themeAttribute(preference: ThemePreference): 'light' | 'dark' | undefined {
  return preference === 'system' ? undefined : preference;
}

/** `Set-Cookie`-style string for document.cookie (not httpOnly: the page writes it). */
export function themeCookie(preference: ThemePreference, secure: boolean): string {
  return [
    `${THEME_COOKIE}=${preference}`,
    'Path=/',
    `Max-Age=${String(ONE_YEAR_SECONDS)}`,
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}
