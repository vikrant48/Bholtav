import { loadScript } from '../load-script';

export const GOOGLE_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

/** The parts of Google Identity Services (`google.accounts.id`) this site uses. */
export interface GoogleCredentialResponse {
  /** The ID token (JWT). */
  credential?: string;
}

export interface GoogleIdConfiguration {
  client_id: string;
  callback: (response: GoogleCredentialResponse) => void;
  ux_mode?: 'popup' | 'redirect';
  auto_select?: boolean;
  cancel_on_tap_outside?: boolean;
  use_fedcm_for_button?: boolean;
}

export interface GoogleButtonConfiguration {
  type?: 'standard' | 'icon';
  theme?: 'outline' | 'filled_blue' | 'filled_black';
  size?: 'large' | 'medium' | 'small';
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  logo_alignment?: 'left' | 'center';
  width?: number;
  locale?: string;
}

export interface GoogleAccountsId {
  initialize(config: GoogleIdConfiguration): void;
  renderButton(parent: HTMLElement, options: GoogleButtonConfiguration): void;
  cancel(): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleAccountsId } };
  }
}

/** Loads Google Identity Services; resolves with `google.accounts.id`, or null if unavailable. */
export async function loadGoogleIdentity(): Promise<GoogleAccountsId | null> {
  try {
    await loadScript(GOOGLE_SCRIPT_SRC);
  } catch {
    return null;
  }
  return window.google?.accounts?.id ?? null;
}
