import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import { StorageKey } from '@/lib/secure-storage';
import { memoryStorage } from '@/test-utils/fake-api';
import { I18nProvider, useI18n } from './i18n-context';
import { loadSavedLanguage, resolveInitialLanguage, saveLanguage } from './language';

describe('resolveInitialLanguage', () => {
  it('prefers the choice saved on this device', () => {
    expect(resolveInitialLanguage('hi', ['en-IN'])).toEqual({ language: 'hi', saved: true });
  });

  it('falls back to the first supported device language', () => {
    expect(resolveInitialLanguage(null, ['fr-FR', 'hi-IN', 'en-IN'])).toEqual({
      language: 'hi',
      saved: false,
    });
  });

  it('ignores an unknown saved value and defaults to English', () => {
    expect(resolveInitialLanguage('xx', ['ta-IN'])).toEqual({ language: 'en', saved: false });
  });
});

describe('saved language', () => {
  it('round-trips through storage', async () => {
    const { storage, values } = memoryStorage();
    await saveLanguage(storage, 'hi');
    expect(values.get(StorageKey.Language)).toBe('hi');
    expect(await loadSavedLanguage(storage)).toBe('hi');
  });
});

function Probe() {
  const { t, setLanguage, applyProfileLanguage } = useI18n();
  return (
    <>
      <Text testID="greeting">{t('tabs.home')}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setLanguage('hi');
        }}
      >
        <Text>pick-hi</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          applyProfileLanguage('hi');
        }}
      >
        <Text>profile-hi</Text>
      </Pressable>
    </>
  );
}

async function renderProbe(hasSavedChoice: boolean) {
  const onSaveChoice = jest.fn((_language: string) => Promise.resolve());
  await render(
    <I18nProvider initialLanguage="en" hasSavedChoice={hasSavedChoice} onSaveChoice={onSaveChoice}>
      <Probe />
    </I18nProvider>,
  );
  return { onSaveChoice };
}

describe('I18nProvider', () => {
  it('re-renders every text at once when the language is switched, and saves the choice', async () => {
    const { onSaveChoice } = await renderProbe(false);
    expect(screen.getByTestId('greeting')).toHaveTextContent('Home');

    await fireEvent.press(screen.getByRole('button', { name: 'pick-hi' }));

    expect(screen.getByTestId('greeting')).toHaveTextContent('होम');
    expect(onSaveChoice).toHaveBeenCalledWith('hi');
  });

  it('uses the profile language when the user has not picked one on this device', async () => {
    const { onSaveChoice } = await renderProbe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'profile-hi' }));
    expect(screen.getByTestId('greeting')).toHaveTextContent('होम');
    expect(onSaveChoice).not.toHaveBeenCalled();
  });

  it('keeps a saved choice over the profile language', async () => {
    await renderProbe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'profile-hi' }));
    expect(screen.getByTestId('greeting')).toHaveTextContent('Home');
  });
});
