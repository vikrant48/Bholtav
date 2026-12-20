/**
 * Website-only English texts (shared ones live in @bholtav/i18n). Every other language file must
 * have every key here (checked by its type).
 */
export const webEn = {
  'nav.label': 'Main',
  'nav.skip_to_content': 'Skip to main content',
  'common.close': 'Close',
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
} as const;

export type WebMessageKey = keyof typeof webEn;
