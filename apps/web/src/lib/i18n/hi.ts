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
  'sell.crop.area_label': 'काटने का हिस्सा',
  'sell.crop.keyboard_hint':
    'बॉक्स या उसके कोनों को खींचें। कीबोर्ड से: तीर कुंजियाँ उसे खिसकाती हैं, Shift + तीर कुंजियाँ उसका आकार बदलती हैं।',
  'sell.crop.progress': 'फ़ोटो {{current}} / {{total}}',
  'sell.crop.skip': 'यह फ़ोटो छोड़ें',
  'sell.crop.use_rest': 'बाकी फ़ोटो बिना काटे जोड़ें',
  'sell.crop.unavailable': 'यह फ़ोटो यहाँ काटी नहीं जा सकती। इसे जैसी है वैसी जोड़ा जाएगा।',
  'sell.location.pin_hint_web': 'सामान की जगह तय करने के लिए पिन खींचें या मैप पर क्लिक करें।',
  'sell.location.pin_center': 'पिन को मैप के बीच में रखें',
  'sell.video.preview_label': 'वीडियो के चुने हुए हिस्से का पूर्वावलोकन',
  'sell.video.reading': 'वीडियो पढ़ा जा रहा है…',
  'sell.preview.edit_step': '{{step}} बदलें',
  'myListings.tabs_label': 'स्थिति के अनुसार लिस्टिंग दिखाएँ',
};
