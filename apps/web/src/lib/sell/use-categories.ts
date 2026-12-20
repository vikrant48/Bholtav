'use client';

import {
  categoriesGet,
  categoriesList,
  type AttributeDefinition,
  type CategoryTreeNode,
  type Client,
} from '@bholtav/api-client';
import { useCallback, useEffect, useState } from 'react';
import { apiError } from '@/lib/api-error';

export interface CategoryTreeState {
  /** The tree (null while loading or after an error). */
  tree: readonly CategoryTreeNode[] | null;
  /** Message key when loading failed. */
  error: string | null;
  retry: () => void;
}

/** GET /v1/categories: the category tree for the category step. */
export function useCategoryTree(client: Client): CategoryTreeState {
  const [state, setState] = useState<{
    tree: readonly CategoryTreeNode[] | null;
    error: string | null;
  }>({ tree: null, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    categoriesList({ client }).then(
      ({ data, error }) => {
        if (!active) return;
        setState(
          data === undefined
            ? { tree: null, error: apiError(error).key }
            : { tree: data.items, error: null },
        );
      },
      (thrown: unknown) => {
        if (active) setState({ tree: null, error: apiError(thrown).key });
      },
    );
    return () => {
      active = false;
    };
  }, [client, attempt]);

  const retry = useCallback(() => {
    setState({ tree: null, error: null });
    setAttempt((value) => value + 1);
  }, []);

  return { ...state, retry };
}

export interface CategoryFieldsState {
  /** The category's merged fields (null while loading, after an error or without a category). */
  fields: readonly AttributeDefinition[] | null;
  error: boolean;
  retry: () => void;
}

interface LoadedFields {
  categoryId: string;
  fields: readonly AttributeDefinition[] | null;
  error: boolean;
}

/** GET /v1/categories/{id}: the listing fields of the listing's category. */
export function useCategoryFields(client: Client, categoryId: string | null): CategoryFieldsState {
  const [loaded, setLoaded] = useState<LoadedFields | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (categoryId === null) return;
    let active = true;
    categoriesGet({ client, path: { ref: categoryId } }).then(
      ({ data }) => {
        if (!active) return;
        setLoaded(
          data === undefined
            ? { categoryId, fields: null, error: true }
            : { categoryId, fields: data.attributes, error: false },
        );
      },
      () => {
        if (active) setLoaded({ categoryId, fields: null, error: true });
      },
    );
    return () => {
      active = false;
    };
  }, [client, categoryId, attempt]);

  const retry = useCallback(() => {
    setLoaded(null);
    setAttempt((value) => value + 1);
  }, []);

  const current = loaded !== null && loaded.categoryId === categoryId ? loaded : null;
  return { fields: current?.fields ?? null, error: current?.error ?? false, retry };
}
