import type { ListingCard } from '@bholtav/api-client';
import { Alert } from 'react-native';
import { useApiErrorReader } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-context';
import { useFavoriteStatus, useToggleFavorite } from './queries';

export interface CardFavorites {
  saved: ReadonlySet<string>;
  /** Undefined for signed-out viewers: cards then show no heart. */
  onToggleSave: ((listing: ListingCard, save: boolean) => void) | undefined;
}

/**
 * Hearts for listing cards: one favourites status call per page of results (`pages`), and an
 * optimistic toggle (an error puts the heart back and is shown in an alert).
 */
export function useCardFavorites(pages: readonly (readonly string[])[]): CardFavorites {
  const { status } = useAuth();
  const readError = useApiErrorReader();
  const saved = useFavoriteStatus(pages);
  const toggle = useToggleFavorite({
    onError: (error) => {
      Alert.alert(readError(error).message);
    },
  });
  return {
    saved,
    onToggleSave:
      status === 'signed-in'
        ? (listing, save) => {
            toggle.mutate({ listingId: listing.id, save });
          }
        : undefined,
  };
}
