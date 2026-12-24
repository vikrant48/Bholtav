# @bholtav/ui-tokens

Design tokens shared by `apps/web`, `apps/admin` (Next.js) and `apps/mobile` (Expo + NativeWind).
These are colours, spacing, radii, typography and breakpoints. The package has no runtime
dependencies and runs unchanged in Node, browsers and React Native. It has no top-level await,
so a CommonJS `tailwind.config.js` can `require()` it.

> **Placeholder brand.** The Bhavbol brand identity is not designed yet. The palette (deep teal +
> saffron) is an accessible placeholder. To rebrand, change the hexes in `src/palette.ts`. The
> tests will fail if any semantic pairing drops below WCAG 2.2 AA.

## What's inside

| Export                                           | What it is                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `palette`                                        | Raw scales `brand`, `accent`, `neutral`, `success`, `warning`, `danger`, `info` (50–950), plus `white` and `black` |
| `lightTheme`, `darkTheme`, `themes`              | Semantic colours (`background`, `text`, `primary`, `onPrimary`, …) typed as `ThemeColors`                          |
| `spacing`, `radii`, `breakpoints`                | Pixel numbers (4px spacing grid, Tailwind-compatible keys)                                                         |
| `fontSizes`, `fontWeights`, `fontFamilies`       | Type scale with Devanagari-friendly line heights, string weights and web font stacks                               |
| `createThemeCss`, `toCssVariables`, `cssVar`     | CSS custom properties for the web                                                                                  |
| `tailwindThemeExtension`, `nativeWindInlineRem`  | `theme.extend` for Tailwind CSS 3.4 / NativeWind v4, and the rem size (16px) NativeWind must use                   |
| `contrastRatio`, `relativeLuminance`, `hexToRgb` | WCAG 2.x contrast maths                                                                                            |

Screens should use **semantic** colours, not palette steps, so that dark mode and a rebrand need
no screen changes.

## Web / admin (Next.js)

Put the stylesheet in the root layout once. The OS colour scheme is followed by default.
`<html data-theme="dark">` or `data-theme="light"` forces a theme, ready for a future in-app toggle.

```tsx
// app/layout.tsx
import { createThemeCss } from '@bholtav/ui-tokens';

const themeCss = createThemeCss(); // trusted constants, safe to inline

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <style dangerouslySetInnerHTML={{ __html: themeCss }} />
      </head>
      <body style={{ background: 'var(--color-background)', fontFamily: 'var(--font-sans)' }}>
        {children}
      </body>
    </html>
  );
}
```

```tsx
import { cssVar } from '@bholtav/ui-tokens';

<button style={{ background: cssVar('primary'), color: cssVar('onPrimary') }}>Make offer</button>;
```

Variables: `--color-<kebab-key>` (e.g. `--color-surface-muted`), `--font-sans`, `--font-mono`,
`--radius-<name>` (e.g. `--radius-md`).

## Mobile (Expo + NativeWind)

```js
// apps/mobile/tailwind.config.js (CommonJS)
const { tailwindThemeExtension } = require('@bholtav/ui-tokens');

module.exports = {
  // content, presets: [require('nativewind/preset')], …
  theme: { extend: tailwindThemeExtension },
};
```

**Required: 1rem = 16px on native.** Tailwind's default spacing, `gap-*` and `leading-*` are in
rem, and NativeWind v4 inlines rem as **14px** on native by default. Without the setting below,
`p-4` is 14px on the phone while `spacing[4]` is 16px, so screens mixing `className` and plain
styles don't line up:

```js
// apps/mobile/metro.config.js
const { nativeWindInlineRem } = require('@bholtav/ui-tokens');

module.exports = withNativeWind(config, {
  input: './src/global.css',
  inlineRem: nativeWindInlineRem,
});
```

Every semantic token gets a `DEFAULT` (light) shade and a `dark` shade, and the names are kebab-case:

```tsx
<View className="bg-background dark:bg-background-dark rounded-lg p-4">
  <Text className="text-base text-text-muted dark:text-text-muted-dark">Asking price</Text>
  <Text className="text-xl text-accent-text dark:text-accent-text-dark">₹ 12,500</Text>
</View>
```

Palette scales are available too (`bg-brand-700`, `bg-accent-100`). If a semantic name matches a
scale name, both live in one entry: `bg-success` is the light semantic colour, `bg-success-dark`
is the dark semantic colour and `bg-success-500` is the raw palette step. Tailwind's default
spacing is kept: with `inlineRem: nativeWindInlineRem` it is the same 4px grid as `spacing`.

For plain React Native styles, use the values directly:

```tsx
import { useColorScheme } from 'react-native';
import { fontSizes, fontWeights, spacing, themes } from '@bholtav/ui-tokens';

const theme = themes[useColorScheme() === 'dark' ? 'dark' : 'light'];
const style = {
  padding: spacing[4],
  backgroundColor: theme.surface,
  color: theme.text,
  fontSize: fontSizes.base.size,
  lineHeight: fontSizes.base.lineHeight,
  fontWeight: fontWeights.semibold,
};
```

**Fonts on native:** no custom font is bundled yet (the brand font is TBD). Leave `fontFamily`
unset, and the platform system font is used. It renders Devanagari on both iOS and Android.
Don't use `'System'`, because it only works on iOS.

## Accessibility

The tests check both themes against WCAG 2.2 AA:

- At least 4.5:1 for text on `background`, `surface` and `surfaceMuted`, `textMuted` on
  `background` and `surface`, every `on*` colour on its fill (including `primaryPressed`) and
  `textInverse` on `text`.
- At least 4.5:1 for `accentText` on `background`, `surface` and `surfaceMuted`.
- At least 3:1 for `focusRing` on `background`, `surface` and `surfaceMuted`, and for
  `borderStrong` on `background` and `surface`.

Usage rules the tests rely on:

- **`accent`, `warning`, `success`, `danger` and `info` are fill colours.** Put their `on*`
  colour on top of them. Don't use them as text on `background`: light `accent` is only about
  2.7:1 there. For saffron text such as prices and offers, use `accentText`.
- **Draw focus rings with an offset** in the surrounding surface colour, e.g.
  `ring-2 ring-focus-ring ring-offset-2 ring-offset-background` on the web. `focusRing` can match
  `primary` (it does in dark mode), so a ring flush against a primary button would be invisible.

Line heights are generous for Hindi. Body sizes (`xs`–`xl`) are at least 1.5× the font size, and
headings (`2xl`–`5xl`) are at least 1.25×.

```ts
import { contrastRatio } from '@bholtav/ui-tokens';

contrastRatio('#777777', '#ffffff'); // ≈ 4.48, fails AA for body text
```

## Scripts

`pnpm --filter @bholtav/ui-tokens build | lint | typecheck | test`
