import { goBack } from '@/lib/navigation';
import { BlockedUsersScreen } from '@/screens/blocked-users-screen';

/** Blocked users (`/blocked-users`): the people the user blocked, with Unblock. */
export default function BlockedUsersRoute() {
  return <BlockedUsersScreen onBack={goBack} />;
}
