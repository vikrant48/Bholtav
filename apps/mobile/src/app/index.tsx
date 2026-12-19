import { env } from '@/lib/env';
import { HomeScreen } from '@/screens/home-screen';

export default function Index() {
  return <HomeScreen apiUrl={env.EXPO_PUBLIC_API_URL} />;
}
