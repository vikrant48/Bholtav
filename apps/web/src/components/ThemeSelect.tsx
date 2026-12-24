'use client';

import { useId } from 'react';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { THEME_PREFERENCES, type ThemePreference } from '@/lib/theme-preference';
import styles from './LanguageSelect.module.css';

export interface ThemeSelectProps {
  label: string;
  value: ThemePreference;
  onChange: (preference: ThemePreference) => void;
}

/** One radio per theme: device setting, light, dark. */
export function ThemeSelect({ label, value, onChange }: ThemeSelectProps) {
  const { t } = useI18n();
  const name = useId();
  return (
    <fieldset className={styles.fieldset}>
      <legend className={styles.legend}>{label}</legend>
      <div className={styles.options}>
        {THEME_PREFERENCES.map((preference) => (
          <label key={preference} className={styles.option}>
            <input
              type="radio"
              name={name}
              value={preference}
              checked={value === preference}
              onChange={() => {
                onChange(preference);
              }}
            />
            {t(`settings.theme.${preference}`)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
