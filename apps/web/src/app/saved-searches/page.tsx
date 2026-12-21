import { pageMetadata } from '@/lib/i18n/metadata';
import { SavedSearchesScreen } from '@/screens/SavedSearchesScreen';

/** Signed-in only (RouteGuard), client-rendered and never indexed. */
export const generateMetadata = pageMetadata('savedSearches.title', { noindex: true });

export default function SavedSearchesPage() {
  return <SavedSearchesScreen />;
}
