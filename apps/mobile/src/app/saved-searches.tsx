import { goBack, openSearch } from '@/lib/navigation';
import { SavedSearchesScreen } from '@/screens/saved-searches-screen';

/** Saved searches (`/saved-searches`). */
export default function SavedSearchesRoute() {
  return <SavedSearchesScreen onOpenSearch={openSearch} onBack={goBack} />;
}
