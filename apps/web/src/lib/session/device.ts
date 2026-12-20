import type { DeviceInfo } from '@bholtav/api-client';

/** localStorage key of this browser's installation ID (a random UUID, not personal data). */
export const INSTALLATION_ID_KEY = 'bholtav.installation_id';
const INSTALLATION_ID = /^[A-Za-z0-9_-]{8,128}$/;

/** Used when storage is blocked (e.g. some private modes): stable for this page load only. */
let memoryInstallationId: string | null = null;

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** This browser's stable installation ID, created on first use. */
export function getInstallationId(storage: Storage | null = safeStorage()): string {
  try {
    const stored = storage?.getItem(INSTALLATION_ID_KEY) ?? null;
    if (stored !== null && INSTALLATION_ID.test(stored)) return stored;
  } catch {
    // Storage blocked: fall through to a new ID.
  }
  const created = memoryInstallationId ?? crypto.randomUUID();
  memoryInstallationId = created;
  try {
    storage?.setItem(INSTALLATION_ID_KEY, created);
  } catch {
    // Quota or privacy settings: the in-memory ID is used for this page load.
  }
  return created;
}

/**
 * A short, non-identifying browser summary for "your devices", e.g. "Chrome · Windows".
 * Only the browser family and OS are kept, never the full user-agent string.
 */
export function describeBrowser(userAgent: string): string | undefined {
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /OPR\//.test(userAgent)
      ? 'Opera'
      : /SamsungBrowser\//.test(userAgent)
        ? 'Samsung Internet'
        : /Firefox\/|FxiOS\//.test(userAgent)
          ? 'Firefox'
          : /Chrome\/|CriOS\//.test(userAgent)
            ? 'Chrome'
            : /Safari\//.test(userAgent)
              ? 'Safari'
              : undefined;
  const os = /Android/.test(userAgent)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(userAgent)
      ? 'iOS'
      : /Windows/.test(userAgent)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(userAgent)
          ? 'macOS'
          : /CrOS/.test(userAgent)
            ? 'ChromeOS'
            : /Linux/.test(userAgent)
              ? 'Linux'
              : undefined;
  if (browser === undefined && os === undefined) return undefined;
  return [browser, os].filter((part) => part !== undefined).join(' · ');
}

/** The `device` sent with every sign-in. */
export function getDeviceInfo(): DeviceInfo {
  const name = describeBrowser(navigator.userAgent);
  return {
    installationId: getInstallationId(),
    platform: 'web',
    ...(name === undefined ? {} : { name }),
  };
}
