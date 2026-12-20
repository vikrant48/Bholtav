import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { type KeyValueStore, StorageKey } from '@/lib/secure-storage';

/** Onboarding is shown once per installation; this flag remembers that it was seen. */
export async function loadOnboardingDone(storage: KeyValueStore): Promise<boolean> {
  return (await storage.get(StorageKey.OnboardingDone)) === '1';
}

interface Onboarding {
  done: boolean;
  complete: () => void;
}

const OnboardingContext = createContext<Onboarding | null>(null);

export function OnboardingProvider({
  initialDone,
  storage,
  children,
}: {
  initialDone: boolean;
  storage: KeyValueStore;
  children: ReactNode;
}) {
  const [done, setDone] = useState(initialDone);
  const complete = useCallback(() => {
    setDone(true);
    storage.set(StorageKey.OnboardingDone, '1').catch(() => {
      // Not remembered: onboarding shows again next time, which is harmless.
    });
  }, [storage]);
  const value = useMemo(() => ({ done, complete }), [done, complete]);
  return <OnboardingContext value={value}>{children}</OnboardingContext>;
}

export function useOnboarding(): Onboarding {
  const onboarding = useContext(OnboardingContext);
  if (onboarding === null)
    throw new Error('useOnboarding must be used inside <OnboardingProvider>');
  return onboarding;
}
