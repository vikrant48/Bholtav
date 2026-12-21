/**
 * Website-only English texts (shared ones live in @bholtav/i18n). Every other language file must
 * have every key here (checked by its type).
 */
export const webEn = {
  'nav.label': 'Main',
  'nav.skip_to_content': 'Skip to main content',
  'account.title': 'Your account',
  'account.signing_out': 'Signing out…',
  'account.deleting': 'Deleting…',
  'profile.photo_preview_alt': 'Preview of your chosen profile photo',
  'sell.crop.area_label': 'Crop area',
  'sell.crop.keyboard_hint':
    'Drag the box or its corners. With the keyboard: arrow keys move it, Shift + arrow keys resize it.',
  'sell.crop.progress': 'Photo {{current}} of {{total}}',
  'sell.crop.skip': 'Skip this photo',
  'sell.crop.use_rest': 'Add the rest without cropping',
  'sell.crop.unavailable': 'This photo cannot be cropped here. It will be added as it is.',
  'sell.location.pin_hint_web': 'Drag the pin or click the map to set where the item is.',
  'sell.location.pin_center': 'Put the pin in the centre of the map',
  'sell.video.preview_label': 'Preview of the chosen part of the video',
  'sell.video.reading': 'Reading the video…',
  'sell.preview.edit_step': 'Edit {{step}}',
  'myListings.tabs_label': 'Show listings by status',
  'myListings.action.view': 'View listing',
  // Buy: home, browse, search (Step 12)
  'browse.breadcrumb': 'You are here',
  'browse.subcategories': 'Types of {{category}}',
  'browse.city.categories': 'Categories in {{city}}',
  'browse.category.description':
    'Buy and sell used {{category}} near you on Bholtav. Compare prices, check photos and videos, and bargain the fair way.',
  'browse.city.description':
    'Used items for sale in {{city}}, {{state}}: mobiles, bikes, furniture and more on Bholtav. Bargain the fair way.',
  'browse.city_category.description':
    'Buy and sell used {{category}} in {{city}}, {{state}} on Bholtav. Compare prices and bargain the fair way.',
  'browse.location.change': 'Change location',
  'browse.location.locating': 'Finding your location…',
  'browse.location.unavailable': 'Your location could not be found. Choose a city instead.',
  'search.input.label': 'Search for items',
  'search.results.load_more': 'Show more results',
  'search.results.loading_more': 'Loading more results…',
  'search.view.label': 'Show results as',
  'search.map.label': 'Map of the search results',
  'search.filters.any': 'Any',
  'search.filters.category_all_in': 'All in {{category}}',
  'search.filters.with_count': '{{label}} ({{count}})',
  // Product page (Step 12)
  'product.gallery.label': 'Photos of {{title}}',
  'product.gallery.previous': 'Previous photo',
  'product.gallery.next': 'Next photo',
  'product.gallery.show_photo': 'Show photo {{index}}',
  'product.gallery.no_photos': 'No photos',
  'product.video.unsupported': 'This video cannot be played in your browser.',
  'product.map_label': 'Map of the approximate area of the item',
  'product.actions_label': 'What you can do',
  'product.share.failed': 'Could not share. Copy the link from the address bar instead.',
} as const;

export type WebMessageKey = keyof typeof webEn;
