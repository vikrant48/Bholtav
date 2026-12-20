'use client';

import { SUPPORTED_LANGUAGES, type SupportedLanguage } from '@bholtav/validation';
import { useId } from 'react';
import { useI18n } from '@/lib/i18n/I18nProvider';
import styles from './LanguageSelect.module.css';

export interface LanguageSelectProps {
  label: string;
  value: SupportedLanguage;
  onChange: (language: SupportedLanguage) => void;
  disabled?: boolean;
}

/** One radio per supported language, each named in its own language (English / हिन्दी). */
export function LanguageSelect({ label, value, onChange, disabled = false }: LanguageSelectProps) {
  const { t } = useI18n();
  const name = useId();
  return (
    <fieldset className={styles.fieldset} disabled={disabled}>
      <legend className={styles.legend}>{label}</legend>
      <div className={styles.options}>
        {SUPPORTED_LANGUAGES.map((language) => (
          <label key={language} className={styles.option} lang={language}>
            <input
              type="radio"
              name={name}
              value={language}
              checked={value === language}
              onChange={() => {
                onChange(language);
              }}
            />
            {t(`language.${language}`)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
