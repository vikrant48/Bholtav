import type { LocalizedText } from './categories.js';

/**
 * Cities with their own browse pages (web SEO `/city/<slug>`, Step 12) and the city picker in the
 * apps. A fixed list in code (user decision, Step 12): a city page shows active listings within
 * `radiusKm` of the centre. Slugs are part of public URLs: never change a shipped slug.
 */
export interface City {
  readonly slug: string;
  readonly name: LocalizedText;
  /** State or union territory (English), for page text and structured data. */
  readonly state: string;
  readonly lat: number;
  readonly lng: number;
  readonly radiusKm: number;
}

const METRO_KM = 30;
const LARGE_KM = 20;
const CITY_KM = 15;

function city(
  slug: string,
  en: string,
  hi: string,
  state: string,
  lat: number,
  lng: number,
  radiusKm: number = CITY_KM,
): City {
  return { slug, name: { en, hi }, state, lat, lng, radiusKm };
}

/** Roughly by population; the picker shows them in this order. */
export const CITIES: readonly City[] = Object.freeze([
  city('mumbai', 'Mumbai', 'मुंबई', 'Maharashtra', 19.076, 72.8777, METRO_KM),
  city('delhi', 'Delhi', 'दिल्ली', 'Delhi', 28.6139, 77.209, METRO_KM),
  city('bengaluru', 'Bengaluru', 'बेंगलुरु', 'Karnataka', 12.9716, 77.5946, METRO_KM),
  city('hyderabad', 'Hyderabad', 'हैदराबाद', 'Telangana', 17.385, 78.4867, METRO_KM),
  city('ahmedabad', 'Ahmedabad', 'अहमदाबाद', 'Gujarat', 23.0225, 72.5714, LARGE_KM),
  city('chennai', 'Chennai', 'चेन्नई', 'Tamil Nadu', 13.0827, 80.2707, METRO_KM),
  city('kolkata', 'Kolkata', 'कोलकाता', 'West Bengal', 22.5726, 88.3639, METRO_KM),
  city('pune', 'Pune', 'पुणे', 'Maharashtra', 18.5204, 73.8567, LARGE_KM),
  city('surat', 'Surat', 'सूरत', 'Gujarat', 21.1702, 72.8311, LARGE_KM),
  city('jaipur', 'Jaipur', 'जयपुर', 'Rajasthan', 26.9124, 75.7873, LARGE_KM),
  city('lucknow', 'Lucknow', 'लखनऊ', 'Uttar Pradesh', 26.8467, 80.9462, LARGE_KM),
  city('kanpur', 'Kanpur', 'कानपुर', 'Uttar Pradesh', 26.4499, 80.3319),
  city('nagpur', 'Nagpur', 'नागपुर', 'Maharashtra', 21.1458, 79.0882),
  city('indore', 'Indore', 'इंदौर', 'Madhya Pradesh', 22.7196, 75.8577),
  city('thane', 'Thane', 'ठाणे', 'Maharashtra', 19.2183, 72.9781),
  city('bhopal', 'Bhopal', 'भोपाल', 'Madhya Pradesh', 23.2599, 77.4126),
  city('visakhapatnam', 'Visakhapatnam', 'विशाखापत्तनम', 'Andhra Pradesh', 17.6868, 83.2185),
  city('patna', 'Patna', 'पटना', 'Bihar', 25.5941, 85.1376),
  city('vadodara', 'Vadodara', 'वडोदरा', 'Gujarat', 22.3072, 73.1812),
  city('ghaziabad', 'Ghaziabad', 'ग़ाज़ियाबाद', 'Uttar Pradesh', 28.6692, 77.4538),
  city('ludhiana', 'Ludhiana', 'लुधियाना', 'Punjab', 30.901, 75.8573),
  city('agra', 'Agra', 'आगरा', 'Uttar Pradesh', 27.1767, 78.0081),
  city('nashik', 'Nashik', 'नासिक', 'Maharashtra', 19.9975, 73.7898),
  city('faridabad', 'Faridabad', 'फ़रीदाबाद', 'Haryana', 28.4089, 77.3178),
  city('meerut', 'Meerut', 'मेरठ', 'Uttar Pradesh', 28.9845, 77.7064),
  city('rajkot', 'Rajkot', 'राजकोट', 'Gujarat', 22.3039, 70.8022),
  city('varanasi', 'Varanasi', 'वाराणसी', 'Uttar Pradesh', 25.3176, 82.9739),
  city('srinagar', 'Srinagar', 'श्रीनगर', 'Jammu and Kashmir', 34.0837, 74.7973),
  city(
    'chhatrapati-sambhajinagar',
    'Chhatrapati Sambhajinagar',
    'छत्रपति संभाजीनगर',
    'Maharashtra',
    19.8762,
    75.3433,
  ),
  city('dhanbad', 'Dhanbad', 'धनबाद', 'Jharkhand', 23.7957, 86.4304),
  city('amritsar', 'Amritsar', 'अमृतसर', 'Punjab', 31.634, 74.8723),
  city('navi-mumbai', 'Navi Mumbai', 'नवी मुंबई', 'Maharashtra', 19.033, 73.0297),
  city('prayagraj', 'Prayagraj', 'प्रयागराज', 'Uttar Pradesh', 25.4358, 81.8463),
  city('ranchi', 'Ranchi', 'रांची', 'Jharkhand', 23.3441, 85.3096),
  city('howrah', 'Howrah', 'हावड़ा', 'West Bengal', 22.5958, 88.2636),
  city('coimbatore', 'Coimbatore', 'कोयंबटूर', 'Tamil Nadu', 11.0168, 76.9558),
  city('jabalpur', 'Jabalpur', 'जबलपुर', 'Madhya Pradesh', 23.1815, 79.9864),
  city('gwalior', 'Gwalior', 'ग्वालियर', 'Madhya Pradesh', 26.2183, 78.1828),
  city('vijayawada', 'Vijayawada', 'विजयवाड़ा', 'Andhra Pradesh', 16.5062, 80.648),
  city('jodhpur', 'Jodhpur', 'जोधपुर', 'Rajasthan', 26.2389, 73.0243),
  city('madurai', 'Madurai', 'मदुरै', 'Tamil Nadu', 9.9252, 78.1198),
  city('raipur', 'Raipur', 'रायपुर', 'Chhattisgarh', 21.2514, 81.6296),
  city('kota', 'Kota', 'कोटा', 'Rajasthan', 25.2138, 75.8648),
  city('guwahati', 'Guwahati', 'गुवाहाटी', 'Assam', 26.1445, 91.7362),
  city('chandigarh', 'Chandigarh', 'चंडीगढ़', 'Chandigarh', 30.7333, 76.7794),
  city('solapur', 'Solapur', 'सोलापुर', 'Maharashtra', 17.6599, 75.9064),
  city('bareilly', 'Bareilly', 'बरेली', 'Uttar Pradesh', 28.367, 79.4304),
  city('mysuru', 'Mysuru', 'मैसूरु', 'Karnataka', 12.2958, 76.6394),
  city('gurugram', 'Gurugram', 'गुरुग्राम', 'Haryana', 28.4595, 77.0266),
  city('noida', 'Noida', 'नोएडा', 'Uttar Pradesh', 28.5355, 77.391),
  city('thiruvananthapuram', 'Thiruvananthapuram', 'तिरुवनंतपुरम', 'Kerala', 8.5241, 76.9366),
  city('kochi', 'Kochi', 'कोच्चि', 'Kerala', 9.9312, 76.2673),
  city('bhubaneswar', 'Bhubaneswar', 'भुवनेश्वर', 'Odisha', 20.2961, 85.8245),
  city('dehradun', 'Dehradun', 'देहरादून', 'Uttarakhand', 30.3165, 78.0322),
  city('jammu', 'Jammu', 'जम्मू', 'Jammu and Kashmir', 32.7266, 74.857),
  city('mangaluru', 'Mangaluru', 'मंगलुरु', 'Karnataka', 12.9141, 74.856),
  city('tiruchirappalli', 'Tiruchirappalli', 'तिरुचिरापल्ली', 'Tamil Nadu', 10.7905, 78.7047),
  city('udaipur', 'Udaipur', 'उदयपुर', 'Rajasthan', 24.5854, 73.7125),
  city('hubballi', 'Hubballi', 'हुब्बल्ली', 'Karnataka', 15.3647, 75.124),
  city('panaji', 'Panaji', 'पणजी', 'Goa', 15.4909, 73.8278),
  city('shimla', 'Shimla', 'शिमला', 'Himachal Pradesh', 31.1048, 77.1734),
  city('puducherry', 'Puducherry', 'पुडुचेरी', 'Puducherry', 11.9416, 79.8083),
]);

const bySlug = new Map(CITIES.map((entry) => [entry.slug, entry]));

/** The city with this slug, or undefined. */
export function findCity(slug: string): City | undefined {
  return bySlug.get(slug);
}

/** The listed city whose centre is closest to a point, if the point is inside its radius. */
export function nearestCity(point: { lat: number; lng: number }): City | undefined {
  let best: { city: City; km: number } | undefined;
  for (const entry of CITIES) {
    const km = greatCircleKm(point, entry);
    if (km <= entry.radiusKm && (best === undefined || km < best.km)) best = { city: entry, km };
  }
  return best?.city;
}

/** Great-circle distance in km (not rounded). */
export function greatCircleKm(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(to.lat - from.lat);
  const dLng = radians(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Distance for display: "800 m", "4.2 km", "35 km". */
export function formatDistanceKm(km: number): { value: number; unit: 'm' | 'km' } {
  if (km < 1) return { value: Math.max(100, Math.round((km * 1000) / 100) * 100), unit: 'm' };
  if (km < 10) return { value: Math.round(km * 10) / 10, unit: 'km' };
  return { value: Math.round(km), unit: 'km' };
}
