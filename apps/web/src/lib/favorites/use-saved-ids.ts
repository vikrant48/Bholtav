'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { fetchSavedIds, setFavorite } from './favorites';

export interface SavedIds {
  /** False while signed out (no hearts are shown then). */
  readonly enabled: boolean;
  isSaved: (listingId: string) => boolean;
  /** Saves or removes at once (optimistic) and rolls back when the API refuses. */
  toggle: (listingId: string) => void;
  /** Message key of the last failed save/remove (null when none). */
  readonly error: string | null;
  clearError: () => void;
}

interface OwnedSet {
  /** The user the set belongs to (so a sign-out or another account never sees it). */
  readonly userId: string;
  readonly ids: ReadonlySet<string>;
}

/**
 * Favourite state for a list of cards (search results, home rows): one batched
 * GET /v1/me/favorites/status per page of new results, plus an optimistic toggle.
 */
export function useSavedIds(listingIds: readonly string[]): SavedIds {
  const { status, session, client } = useAuth();
  const userId = status === 'signed-in' ? (session?.user.id ?? null) : null;
  const [saved, setSaved] = useState<OwnedSet | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** IDs already asked about, per user. */
  const asked = useRef<{ userId: string | null; ids: Set<string> }>({
    userId: null,
    ids: new Set(),
  });
  const busy = useRef(new Set<string>());
  const key = listingIds.join(',');
  const ids = useMemo(() => (key === '' ? [] : key.split(',')), [key]);

  useEffect(() => {
    if (userId === null) return;
    if (asked.current.userId !== userId) asked.current = { userId, ids: new Set() };
    const missing = ids.filter((id) => !asked.current.ids.has(id));
    if (missing.length === 0) return;
    for (const id of missing) asked.current.ids.add(id);
    void fetchSavedIds(client, missing).then((result) => {
      if (result === null) {
        // Ask again next time these cards are shown.
        for (const id of missing) asked.current.ids.delete(id);
        return;
      }
      setSaved((current) => {
        const next = new Set(current?.userId === userId ? current.ids : []);
        for (const id of missing) {
          if (result.has(id)) next.add(id);
        }
        return { userId, ids: next };
      });
    });
  }, [client, userId, ids]);

  const current = userId !== null && saved?.userId === userId ? saved.ids : null;

  const update = useCallback(
    (owner: string, listingId: string, value: boolean) => {
      setSaved((previous) => {
        const next = new Set(previous?.userId === owner ? previous.ids : []);
        if (value) next.add(listingId);
        else next.delete(listingId);
        return { userId: owner, ids: next };
      });
    },
    [setSaved],
  );

  const toggle = useCallback(
    (listingId: string) => {
      if (userId === null || busy.current.has(listingId)) return;
      const save = !(current?.has(listingId) ?? false);
      busy.current.add(listingId);
      setError(null);
      update(userId, listingId, save);
      void setFavorite(client, listingId, save).then((result) => {
        busy.current.delete(listingId);
        if (result.ok) return;
        update(userId, listingId, !save);
        setError(result.key);
      });
    },
    [client, current, update, userId],
  );

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  return {
    enabled: userId !== null,
    isSaved: (listingId) => current?.has(listingId) ?? false,
    toggle,
    error,
    clearError,
  };
}

/** Favourite state of one listing (the product page). `null` while it is not known yet. */
export function useFavorite(listingId: string, enabled: boolean) {
  const { status, session, client } = useAuth();
  const userId = enabled && status === 'signed-in' ? (session?.user.id ?? null) : null;
  const [state, setState] = useState<{ key: string; saved: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = `${userId ?? ''}|${listingId}`;

  useEffect(() => {
    if (userId === null) return;
    let active = true;
    void fetchSavedIds(client, [listingId]).then((result) => {
      if (active && result !== null) setState({ key, saved: result.has(listingId) });
    });
    return () => {
      active = false;
    };
  }, [client, key, listingId, userId]);

  const saved = userId !== null && state?.key === key ? state.saved : null;

  const toggle = async (): Promise<'saved' | 'removed' | 'failed'> => {
    if (userId === null || busy) return 'failed';
    const save = saved !== true;
    setBusy(true);
    setError(null);
    setState({ key, saved: save });
    const result = await setFavorite(client, listingId, save);
    setBusy(false);
    if (result.ok) return save ? 'saved' : 'removed';
    setState({ key, saved: !save });
    setError(result.key);
    return 'failed';
  };

  return { saved, busy, error, toggle };
}
