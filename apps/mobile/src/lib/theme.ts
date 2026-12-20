import { darkTheme, lightTheme, type ThemeColors } from '@bholtav/ui-tokens';
import { useColorScheme } from 'react-native';

/**
 * Semantic colours for props that take a colour value instead of a class (tab bar tints,
 * placeholder text). Follows the system light/dark setting, like the `dark:` classes.
 */
export function useThemeColors(): ThemeColors {
  return useColorScheme() === 'dark' ? darkTheme : lightTheme;
}
