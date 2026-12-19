import { expoAppConfig } from '@bholtav/config/eslint/expo';

export default [
  ...expoAppConfig({ tsconfigRootDir: import.meta.dirname }),
  {
    // Expo/Metro/Babel/Tailwind config files are CommonJS.
    files: ['*.config.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { module: 'writable', require: 'readonly', __dirname: 'readonly' },
    },
  },
];
