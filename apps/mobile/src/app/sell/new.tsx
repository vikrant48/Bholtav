import { router } from 'expo-router';
import { SellNewScreen } from '@/screens/sell-wizard-screen';

/** Start a listing: choose the category; the draft is created and the wizard continues. */
export default function SellNewRoute() {
  return (
    <SellNewScreen
      onCreated={(listing) => {
        router.replace({ pathname: '/sell/[id]', params: { id: listing.id, step: 'details' } });
      }}
      onExit={() => {
        router.back();
      }}
      onProfileRequired={() => {
        router.push('/profile-edit');
      }}
    />
  );
}
