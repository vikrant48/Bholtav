// Root ESLint config: covers repo-level scripts. Each app/package has its own eslint.config.*.
import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    // apps/* and packages/* have their own configs; .github/modernize belongs to a VS Code extension.
    ignores: ['apps/**', 'packages/**', '**/node_modules/**', '**/dist/**', '.github/modernize/**'],
  },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: { globals: { ...globals.node } },
  },
];
