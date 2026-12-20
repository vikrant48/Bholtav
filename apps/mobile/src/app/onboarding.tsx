import { useOnboarding } from '@/lib/onboarding';
import { OnboardingScreen } from '@/screens/onboarding-screen';

export default function OnboardingRoute() {
  const { complete } = useOnboarding();
  // Completing removes this screen (Stack.Protected) and the sign-in screens show.
  return <OnboardingScreen onDone={complete} />;
}
