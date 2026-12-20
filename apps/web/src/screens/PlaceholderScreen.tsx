'use client';

import { Screen } from '@/components/Screen';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/I18nProvider';

/** A tab whose feature comes in a later step (search, sell, chats). */
export function PlaceholderScreen({ title, body }: { title: AppMessageKey; body: AppMessageKey }) {
  const { t } = useI18n();
  return (
    <Screen title={t(title)}>
      <p>{t(body)}</p>
    </Screen>
  );
}
