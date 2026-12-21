import { savedSearchNameSchema } from '@bholtav/validation';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Switch, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { TextField } from '@/components/text-field';
import { useI18n } from '@/lib/i18n/i18n-context';

export interface SavedSearchSheetValues {
  name: string;
  alertsEnabled: boolean;
}

/**
 * Name (and alerts switch) for a saved search: used to save the current search and to rename
 * one. Rendered only while open, so each opening starts from `initialName`.
 */
export function SavedSearchSheet({
  title,
  initialName,
  showAlertsSwitch,
  saving,
  error,
  onSubmit,
  onClose,
}: {
  title: string;
  initialName: string;
  /** Saving a new search asks whether to send alerts; renaming does not. */
  showAlertsSwitch: boolean;
  saving: boolean;
  /** Translated error from the API (duplicate, limit…). */
  error: string | null;
  onSubmit: (values: SavedSearchSheetValues) => void;
  onClose: () => void;
}) {
  const { t, translateCode } = useI18n();
  const [name, setName] = useState(initialName);
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [nameError, setNameError] = useState<string | undefined>(undefined);

  const submit = () => {
    const parsed = savedSearchNameSchema.safeParse(name);
    if (!parsed.success) {
      setNameError(translateCode(parsed.error.issues[0]?.message ?? 'validation.invalid'));
      return;
    }
    setNameError(undefined);
    onSubmit({ name: parsed.data, alertsEnabled });
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
          onPress={onClose}
          className="flex-1 bg-black/40"
        />
        <View className="gap-4 rounded-t-2xl bg-background px-6 pb-8 pt-4 dark:bg-background-dark">
          <Text
            accessibilityRole="header"
            className="text-xl font-bold text-text dark:text-text-dark"
          >
            {title}
          </Text>
          {error === null ? null : <Notice message={error} />}
          <TextField
            label={t('savedSearches.name_label')}
            placeholder={t('savedSearches.name_placeholder')}
            hint={t('savedSearches.name_hint')}
            error={nameError}
            value={name}
            onChangeText={setName}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={submit}
          />
          {showAlertsSwitch ? (
            <View className="min-h-12 flex-row items-center justify-between gap-3">
              <Text className="flex-1 text-base text-text dark:text-text-dark">
                {t('savedSearches.alerts_label')}
              </Text>
              <Switch
                accessibilityLabel={t('savedSearches.alerts_label')}
                value={alertsEnabled}
                onValueChange={setAlertsEnabled}
              />
            </View>
          ) : null}
          <Button label={t('common.save')} loading={saving} onPress={submit} />
          <Button label={t('common.cancel')} variant="ghost" onPress={onClose} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
