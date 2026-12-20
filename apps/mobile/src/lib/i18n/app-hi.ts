import type { AppOnlyMessageKey } from './app-en';

/** Hindi texts used only by the mobile app. The type makes a missing key a compile error. */
export const appHi: Readonly<Record<AppOnlyMessageKey, string>> = {
  'onboarding.progress': 'चरण {{current}} / {{total}}',
  'profile.photo_preview': 'चुनी गई प्रोफ़ाइल फ़ोटो',
  'sell.crop.area': 'काटने का हिस्सा',
  'sell.crop.grow': 'काटने का हिस्सा बड़ा करें',
  'sell.crop.shrink': 'काटने का हिस्सा छोटा करें',
  'sell.video.preview_label': 'वीडियो प्रीव्यू',
  'sell.video.timeline': 'वीडियो में क्लिप की जगह',
  'sell.video.start_earlier': 'पहले से शुरू करें',
  'sell.video.start_later': 'बाद से शुरू करें',
  'sell.video.shorter': 'छोटी क्लिप',
  'sell.video.longer': 'लंबी क्लिप',
  'sell.photos.order_hint': 'फ़ोटो {{index}} / {{count}}',
  'myListings.tabs_label': 'स्थिति के अनुसार देखें',
  'sell.details.search': 'खोजें',
};
