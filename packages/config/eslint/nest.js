// ESLint flat config for NestJS services (api, realtime, worker).
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { baseConfig } from './base.js';

/**
 * @param {{ tsconfigRootDir: string }} options
 */
export function nestConfig({ tsconfigRootDir }) {
  return tseslint.config(...baseConfig({ tsconfigRootDir }), {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      // Nest modules are intentionally empty classes carrying a @Module() decorator.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      // Nest's logger is used instead of console in services.
      'no-console': 'error',
    },
  });
}
