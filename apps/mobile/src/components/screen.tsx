import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

/** A scrollable, keyboard-aware page with the app background (light/dark from the system). */
export function Screen({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <SafeAreaView className="flex-1 bg-background dark:bg-background-dark" testID={testID}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerClassName="grow gap-4 px-6 py-8"
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
