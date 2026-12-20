import type { SellStep } from '@bholtav/validation';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef } from 'react';
import type { SellWizardHandle } from '@/components/sell/sell-wizard';
import { SellWizardScreen } from '@/screens/sell-wizard-screen';

/** The sell wizard for one listing: `/sell/<id>?step=<step>` (a reload resumes there). */
export default function SellWizardRoute() {
  const { id, step } = useLocalSearchParams<{ id: string; step?: string }>();
  const wizard = useRef<SellWizardHandle>(null);

  // Leaving the screen (another screen on top, or going back) saves what is still waiting.
  useFocusEffect(
    useCallback(
      () => () => {
        void wizard.current?.flush();
      },
      [],
    ),
  );

  const onStepChange = useCallback((next: SellStep) => {
    router.setParams({ step: next });
  }, []);

  return (
    <SellWizardScreen
      ref={wizard}
      listingId={id}
      step={step}
      onStepChange={onStepChange}
      onExit={() => {
        if (router.canGoBack()) router.back();
        else router.replace('/sell');
      }}
      onPublished={() => {
        router.replace('/sell/published');
      }}
      onProfileRequired={() => {
        router.push('/profile-edit');
      }}
    />
  );
}
