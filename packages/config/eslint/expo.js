// ESLint flat config for the Expo (React Native) app.
import expoConfig from 'eslint-config-expo/flat.js';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';
import { sharedTsRules } from './base.js';

/**
 * @param {{ tsconfigRootDir: string }} options
 */
export function expoAppConfig({ tsconfigRootDir }) {
  return tseslint.config(
    { ignores: ['.expo/**', 'dist/**', 'coverage/**', 'android/**', 'ios/**', 'expo-env.d.ts'] },
    ...expoConfig,
    {
      files: ['**/*.{ts,tsx}'],
      extends: [...tseslint.configs.strictTypeChecked],
      languageOptions: {
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      rules: sharedTsRules,
    },
    {
      // Set explicitly: eslint-plugin-react's 'detect' mode calls an API removed in ESLint 10.
      settings: { react: { version: '19.3' } },
    },
    prettier,
  );
}
