import type { WebMessageKey } from './en';

/** Website-only Hindi texts. The type makes a missing key a compile error. */
export const webHi: Readonly<Record<WebMessageKey, string>> = {
  'nav.label': 'मुख्य',
  'nav.skip_to_content': 'मुख्य सामग्री पर जाएँ',
  'common.close': 'बंद करें',
  'account.title': 'आपका खाता',
  'account.signing_out': 'साइन आउट हो रहा है…',
  'account.deleting': 'हटाया जा रहा है…',
  'profile.photo_preview_alt': 'आपकी चुनी हुई प्रोफ़ाइल फ़ोटो का पूर्वावलोकन',
};
