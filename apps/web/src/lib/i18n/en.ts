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
  // Chat (Step 14)
  'chat.messages_label': 'Messages',
  'chat.composer.counter': '{{count}}/{{max}}',
  'chat.photo.choose_label': 'Choose a photo to send',
  // Offers (Step 15)
  'offer.duration.hours_minutes': '{{hours}} h {{minutes}} min',
  'offer.duration.minutes': '{{minutes}} min',
  'offer.duration.less_than_minute': 'less than a minute',
  'offer.reserved.time_left': '{{time}} left',
  'offer.loading_state': 'Checking your offer…',
  'offer.card.your_note': 'Note: {{message}}',
  'offer.card.actions_label': 'Reply to this offer',
  'offer.card.sending': 'Sending…',
  'offer.make.rupees_placeholder': 'Amount in ₹',
  'myListings.card.offers_link': 'See chats',
  // Orders + payments (Step 17)
  'buy.secure_pay.how_short':
    'Your money is held safely and paid to the seller only after you get the item.',
  'order.duration.days_hours': '{{days}} d {{hours}} h',
  'orders.tabs_label': 'Show orders',
  'orders.load_more': 'Show more orders',
  'orders.all': 'All orders',
  'order.amounts_title': 'Amount',
  'order.actions_label': 'What you can do',
  'order.refund_title': 'Refund',
  'order.ticket_title': 'Support',
  'pay.open_order': 'Open the order',
  'payout.section.about': 'About you',
  'payout.section.address': 'Address',
  'payout.section.bank': 'Bank account',
  'payout.requirement': '{{field}}: {{reason}}',
  'order.confirm.mark_handed_over_body_short':
    'Only do this after the buyer has the item. The money is released to you later unless the buyer reports a problem.',
  // Reviews + Trust Score (Step 18)
  'trust.badges_label': 'Badges',
  'trust.about_title': 'What is the Trust Score?',
  'review.form.star_choice': '{{stars}}: {{label}}',
  'reviews.loading_more': 'Loading more reviews…',
  'profile.public.meta_description': 'Trust Score, badges and reviews of {{name}} on Bholtav.',
  // Moderation, reports and blocks (Step 19)
  'moderation.retry_time': 'on {{date}} at {{time}}',
  'block.list.loading_more': 'Loading more…',
  'block.list.unblock_named': 'Unblock {{name}}',
  'profile.public.safety_label': 'Report or block',
} as const;

export type WebMessageKey = keyof typeof webEn;
