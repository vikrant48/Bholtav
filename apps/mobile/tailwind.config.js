const { tailwindThemeExtension } = require('@bholtav/ui-tokens');

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    // Shared design tokens: semantic colours (bg-background dark:bg-background-dark, …), radii
    // and font sizes from packages/ui-tokens.
    extend: tailwindThemeExtension,
  },
  plugins: [],
};
