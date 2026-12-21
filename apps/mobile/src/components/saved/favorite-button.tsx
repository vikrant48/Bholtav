import { Pressable, Text } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';

/**
 * The heart on listing cards: saved (filled) or not. A round 44 px touch target that sits on
 * the cover photo. Text glyphs until the app has an icon set (see the tabs layout).
 */
export function FavoriteButton({
  title,
  saved,
  onToggle,
}: {
  /** The listing's title, for the screen reader label. */
  title: string;
  saved: boolean;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        saved ? t('favorites.unsave_label', { title }) : t('favorites.save_label', { title })
      }
      accessibilityState={{ selected: saved }}
      hitSlop={4}
      onPress={onToggle}
      className="h-11 w-11 items-center justify-center rounded-full bg-black/50 active:opacity-70"
    >
      <Text className={`text-xl ${saved ? 'text-danger dark:text-danger-dark' : 'text-white'}`}>
        {saved ? '♥' : '♡'}
      </Text>
    </Pressable>
  );
}
