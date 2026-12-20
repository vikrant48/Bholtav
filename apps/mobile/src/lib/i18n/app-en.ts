/**
 * English texts used only by the mobile app. Shared texts live in @bholtav/i18n; put a text
 * there instead if the website needs it too.
 */
export const appEn = {
  'onboarding.progress': 'Step {{current}} of {{total}}',
  'profile.photo_preview': 'Selected profile photo',
  'sell.crop.area': 'Crop area',
  'sell.crop.grow': 'Make the crop area larger',
  'sell.crop.shrink': 'Make the crop area smaller',
  'sell.video.preview_label': 'Video preview',
  'sell.video.timeline': 'Position of the clip in the video',
  'sell.video.start_earlier': 'Start earlier',
  'sell.video.start_later': 'Start later',
  'sell.video.shorter': 'Shorter clip',
  'sell.video.longer': 'Longer clip',
  'sell.photos.order_hint': 'Photo {{index}} of {{count}}',
  'myListings.tabs_label': 'Filter by status',
  'sell.details.search': 'Search',
} as const;

export type AppOnlyMessageKey = keyof typeof appEn;
