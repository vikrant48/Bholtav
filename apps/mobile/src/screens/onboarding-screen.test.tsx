import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { fakeApi } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { OnboardingScreen } from './onboarding-screen';

async function renderOnboarding() {
  const onDone = jest.fn();
  await renderApp(<OnboardingScreen onDone={onDone} />, {
    services: createTestServices({ fetch: fakeApi({}).fetch }),
  });
  return { onDone };
}

describe('OnboardingScreen', () => {
  it('walks through three slides and finishes with Get started', async () => {
    const { onDone } = await renderOnboarding();
    expect(screen.getByText('Sell what you no longer use')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Find great deals near you')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Bargain the fair way')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Get started' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('can be skipped', async () => {
    const { onDone } = await renderOnboarding();
    await fireEvent.press(screen.getByRole('button', { name: 'Skip' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
