/**
 * Search-time synonyms so Hindi, English and Hinglish find the same items (brief §8.5:
 * "मोबाइल" and "mobile" find the same listings). Each line is one group of equivalent terms
 * (Solr format, applied by a `synonym_graph` filter when searching, never when indexing, so the
 * list can change without reindexing — only an index settings update).
 *
 * Words are lower case; Devanagari spellings are listed with and without nukta where both are
 * common. Add common marketplace words here; keep each group to one meaning.
 */
export const SEARCH_SYNONYMS: readonly string[] = [
  // Electronics
  'mobile, mobiles, मोबाइल, phone, phones, फोन, फ़ोन, smartphone, स्मार्टफोन, cellphone',
  'laptop, laptops, लैपटॉप, notebook computer',
  'computer, कंप्यूटर, कम्प्यूटर, desktop, pc',
  'tablet, टैबलेट, tab, ipad',
  'tv, टीवी, television, टेलीविजन, led tv',
  'fridge, फ्रिज, फ़्रिज, refrigerator, रेफ्रिजरेटर',
  'ac, एसी, air conditioner, एयर कंडीशनर',
  'cooler, कूलर, air cooler',
  'washing machine, वॉशिंग मशीन, वाशिंग मशीन, washer',
  'camera, कैमरा',
  'headphones, हेडफोन, earphones, ईयरफोन, earbuds',
  'speaker, स्पीकर',
  'charger, चार्जर',
  'fan, पंखा, pankha, ceiling fan',
  'mixer, मिक्सर, mixer grinder, मिक्सी, mixie',
  'inverter, इन्वर्टर, इनवर्टर',
  // Vehicles
  'car, cars, कार, gaadi, gadi, गाड़ी, गाडी, four wheeler',
  'bike, bikes, बाइक, motorcycle, मोटरसाइकिल, motorbike',
  'scooter, स्कूटर, scooty, स्कूटी',
  'cycle, साइकिल, bicycle, साईकिल',
  'tyre, tyres, टायर, tire, tires',
  'helmet, हेलमेट',
  // Furniture and home
  'sofa, सोफा, सोफ़ा, couch, sofa set',
  'bed, बेड, पलंग, palang, cot',
  'mattress, गद्दा, gadda, मैट्रेस',
  'chair, chairs, कुर्सी, kursi',
  'table, टेबल, मेज, मेज़, mez',
  'almirah, अलमारी, almari, wardrobe, cupboard',
  'dining table, डाइनिंग टेबल',
  'study table, स्टडी टेबल, desk',
  'curtain, curtains, पर्दा, पर्दे, parda',
  'utensils, बर्तन, bartan',
  // Fashion and others
  'clothes, कपड़े, कपडे, kapde, clothing',
  'shoes, जूते, joote, juta, footwear',
  'watch, घड़ी, घडी, ghadi, wristwatch',
  'bag, बैग, bags',
  'books, किताब, किताबें, kitab, kitaben, book',
  'toys, खिलौने, khilone, toy',
  'gym, जिम, exercise, treadmill, ट्रेडमिल',
  // Condition words buyers type
  'new, नया, naya, brand new',
  'old, पुराना, purana, used, second hand, सेकंड हैंड',
];
