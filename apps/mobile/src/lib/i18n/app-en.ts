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
  'myListings.action.view': 'View',
  'sell.details.search': 'Search',
  'search.results.load_more': 'Load more',
  'search.results.loading_more': 'Loading more items',
  'search.view.label': 'Show results as',
  'search.input.clear': 'Clear search',
  'search.sort.open': 'Sort: {{sort}}',
  'search.map.label': 'Map of the results',
  'search.map.cluster': '{{count}} items here. Tap to zoom in.',
  'search.map.unavailable': 'The map cannot be shown right now.',
  'search.filters.price_invalid': 'Enter whole rupees, with the minimum not above the maximum.',
  'search.filters.range_invalid': 'Enter numbers, with the minimum not above the maximum.',
  'browse.location.search': 'Search cities',
  'browse.location.unavailable': 'Could not read your location. Try again or choose a city.',
  'browse.location.locating': 'Finding your location…',
  'browse.location.change': 'Change location',
  'browse.category.subcategories': 'Sub-categories',
  'product.gallery': 'Photos of the item',
  'product.map_label': 'Map of the approximate area',
  'product.video.label': 'Video of the item',
  'product.seller.avatar': 'Profile photo of {{name}}',
} as const;

export type AppOnlyMessageKey = keyof typeof appEn;
