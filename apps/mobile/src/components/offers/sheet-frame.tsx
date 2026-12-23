import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';

/** A bottom sheet for the offer forms: dimmed backdrop (tap to close), title and content. */
export function SheetFrame({
  title,
  onClose,
  children,
  testID,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testID?: string;
}) {
  const { t } = useI18n();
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
        <ScrollView
          testID={testID}
          keyboardShouldPersistTaps="handled"
          className="max-h-[85%] grow-0 rounded-t-2xl bg-background dark:bg-background-dark"
          contentContainerClassName="gap-4 px-6 pb-8 pt-4"
        >
          <Text
            accessibilityRole="header"
            className="text-xl font-bold text-text dark:text-text-dark"
          >
            {title}
          </Text>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
