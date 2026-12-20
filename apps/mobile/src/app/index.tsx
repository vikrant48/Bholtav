import { apiClient } from '@/lib/api-client';
import { HomeScreen } from '@/screens/home-screen';

export default function Index() {
  return <HomeScreen client={apiClient} />;
}
