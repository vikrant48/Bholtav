import { Text, View } from 'react-native';

export type NoticeTone = 'error' | 'info' | 'success';

const toneClasses: Record<NoticeTone, { box: string; text: string }> = {
  error: { box: 'bg-danger dark:bg-danger-dark', text: 'text-on-danger dark:text-on-danger-dark' },
  info: { box: 'bg-info dark:bg-info-dark', text: 'text-on-info dark:text-on-info-dark' },
  success: {
    box: 'bg-success dark:bg-success-dark',
    text: 'text-on-success dark:text-on-success-dark',
  },
};

/** A message box (errors, confirmations), announced to screen readers when it appears. */
export function Notice({ message, tone = 'error' }: { message: string; tone?: NoticeTone }) {
  const classes = toneClasses[tone];
  return (
    <View
      accessibilityRole={tone === 'error' ? 'alert' : 'text'}
      accessibilityLiveRegion="polite"
      className={`rounded-lg px-4 py-3 ${classes.box}`}
    >
      <Text className={`text-base ${classes.text}`}>{message}</Text>
    </View>
  );
}
