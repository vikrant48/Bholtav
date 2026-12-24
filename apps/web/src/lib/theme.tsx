'use client';

import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { type ThemePreference, themeAttribute, themeCookie } from './theme-preference';

interface ThemeState {
  preference: ThemePreference;
  /** Switches the theme now and saves it in a cookie (the server renders the next page in it). */
  setPreference: (preference: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeState | null>(null);

/** Settings → Theme. The server sets `<html data-theme>` from the cookie for the first paint. */
export function ThemeProvider({
  initialPreference,
  children,
}: {
  initialPreference: ThemePreference;
  children: ReactNode;
}) {
  const [preference, setPreferenceState] = useState(initialPreference);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    document.cookie = themeCookie(next, window.location.protocol === 'https:');
    const attribute = themeAttribute(next);
    if (attribute === undefined) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = attribute;
  }, []);

  const value = useMemo(() => ({ preference, setPreference }), [preference, setPreference]);
  return <ThemeContext value={value}>{children}</ThemeContext>;
}

export function useThemePreference(): ThemeState {
  const state = useContext(ThemeContext);
  if (state === null) throw new Error('useThemePreference must be used inside <ThemeProvider>');
  return state;
}
