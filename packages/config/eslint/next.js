// ESLint flat config for Next.js apps (web, admin).
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';
import { sharedTsRules } from './base.js';

/**
 * @param {{ tsconfigRootDir: string }} options
 */
export function nextConfig({ tsconfigRootDir }) {
  return tseslint.config(
    { ignores: ['.next/**', 'out/**', 'build/**', 'coverage/**', 'next-env.d.ts'] },
    ...nextVitals,
    ...nextTs,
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
