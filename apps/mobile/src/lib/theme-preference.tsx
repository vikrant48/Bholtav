import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { Appearance } from 'react-native';
import { type KeyValueStore, StorageKey } from '@/lib/secure-storage';

/** Settings → Theme: follow the device, or always light / dark. */
export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

function isThemePreference(value: string | null): value is ThemePreference {
  return value !== null && (THEME_PREFERENCES as readonly string[]).includes(value);
}

/** The saved choice; the device setting when nothing (or something unknown) is saved. */
export async function loadThemePreference(storage: KeyValueStore): Promise<ThemePreference> {
  const saved = await storage.get(StorageKey.Theme);
  return isThemePreference(saved) ? saved : 'system';
}

/**
 * Applies a choice to the whole app: React Native's `useColorScheme()` and NativeWind's `dark:`
 * classes both follow `Appearance`.
 */
export function applyThemePreference(preference: ThemePreference): void {
  Appearance.setColorScheme(preference === 'system' ? 'auto' : preference);
}

interface ThemePreferenceState {
  preference: ThemePreference;
  /** Switches the theme now and remembers it on this device. */
  setPreference: (preference: ThemePreference) => void;
}

const ThemePreferenceContext = createContext<ThemePreferenceState | null>(null);

export function ThemePreferenceProvider({
  initialPreference,
  storage,
  children,
}: {
  initialPreference: ThemePreference;
  storage: KeyValueStore;
  children: ReactNode;
}) {
  const [preference, setPreferenceState] = useState(initialPreference);

  useLayoutEffect(() => {
    applyThemePreference(preference);
  }, [preference]);

  const setPreference = useCallback(
    (next: ThemePreference) => {
      setPreferenceState(next);
      storage.set(StorageKey.Theme, next).catch(() => {
        // Not remembered on this device; the theme still changes for now.
      });
    },
    [storage],
  );

  const value = useMemo(() => ({ preference, setPreference }), [preference, setPreference]);
  return <ThemePreferenceContext value={value}>{children}</ThemePreferenceContext>;
}

export function useThemePreference(): ThemePreferenceState {
  const state = useContext(ThemePreferenceContext);
  if (state === null) {
    throw new Error('useThemePreference must be used inside <ThemePreferenceProvider>');
  }
  return state;
}
