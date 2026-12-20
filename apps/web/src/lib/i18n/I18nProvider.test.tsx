// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, useI18n } from './I18nProvider';

afterEach(cleanup);

function Probe() {
  const { t, translateCode, setLanguage, hasSavedChoice } = useI18n();
  return (
    <div>
      <p>{t('tabs.home')}</p>
      <p>{translateCode('auth.otp_invalid')}</p>
      <p>{translateCode('some.unknown_code')}</p>
      <p>{hasSavedChoice ? 'saved' : 'not-saved'}</p>
      <button
        type="button"
        onClick={() => {
          setLanguage('hi');
        }}
      >
        switch
      </button>
    </div>
  );
}

describe('I18nProvider', () => {
  it('translates, maps unknown codes to a generic text, and switches language at once', () => {
    const onLanguageChange = vi.fn();
    render(
      <I18nProvider initialLanguage="en" initialSaved={false} onLanguageChange={onLanguageChange}>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByText('Home')).toBeTruthy();
    expect(screen.getByText('This code is wrong. Check the SMS and try again.')).toBeTruthy();
    expect(screen.getByText('Please check this value.')).toBeTruthy();
    expect(screen.getByText('not-saved')).toBeTruthy();

    act(() => {
      screen.getByRole('button', { name: 'switch' }).click();
    });

    expect(screen.getByText('होम')).toBeTruthy();
    expect(screen.getByText('saved')).toBeTruthy();
    expect(document.documentElement.lang).toBe('hi');
    expect(onLanguageChange).toHaveBeenCalledWith('hi');
  });
});
