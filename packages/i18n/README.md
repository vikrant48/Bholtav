# @bholtav/i18n

UI text for the mobile app and the website, in every supported language (English and Hindi), plus a
small translator. Plain TypeScript with no React, so it works in both apps (which use different
React versions) and in tests.

## Usage

```ts
import {
  createTranslator,
  mergeCatalogs,
  sharedCatalogs,
  readApiError,
  hasMessage,
} from '@bholtav/i18n';

const catalogs = mergeCatalogs(sharedCatalogs, appCatalogs); // app texts are optional
const t = createTranslator('hi', catalogs);
t('auth.otp.resend_in', { seconds: 42 }); // "42 सेकंड में कोड दोबारा भेजें"

// Any error from a generated API call → message keys (whole form + per field).
const info = readApiError(error, (key) => hasMessage(catalogs, key));
showError(t(info.key));
```

- Keys are stable: screens use them, and server codes (`validation.*`, `auth.*`,
  `rate_limit.exceeded`, `profile.not_found`) arrive in API errors. A test checks that every code the
  API can return has text.
- A key missing in Hindi falls back to English; a key missing everywhere shows the key itself.
- `{{name}}` is filled from the params; every language must use the same placeholders (tested).
- `matchLanguage(['hi-IN', 'en'])` picks the first supported device/browser language.

## Adding a language

1. Add its code to `SUPPORTED_LANGUAGES` in `@bholtav/validation` (`src/profile.ts`).
2. Copy `src/hi.ts` to `src/<code>.ts` and translate it (the type reports any missing key).
3. List it in `src/catalogs.ts`, plus each app's own catalog if it has one.

No screen code changes.
