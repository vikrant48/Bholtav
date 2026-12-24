import { useLocalSearchParams } from 'expo-router';
import { goBack } from '@/lib/navigation';
import { PublicProfileScreen } from '@/screens/public-profile-screen';

/** A user's public profile (`/user/<id>`), opened from the seller card on a product page. */
export default function PublicProfileRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PublicProfileScreen key={id} userId={id} onBack={goBack} />;
}
