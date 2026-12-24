import type { BannedTermCategory, BannedTermSeverity } from '@bholtav/validation';

/** A banned term as listed in code (normalized and upserted by `pnpm db:seed-moderation`). */
export interface SeedBannedTerm {
  readonly term: string;
  readonly severity: BannedTermSeverity;
  readonly category: BannedTermCategory;
}

const block = (category: BannedTermCategory, ...terms: string[]): SeedBannedTerm[] =>
  terms.map((term) => ({ term, severity: 'block', category }));
const review = (category: BannedTermCategory, ...terms: string[]): SeedBannedTerm[] =>
  terms.map((term) => ({ term, severity: 'review', category }));

/**
 * The starting list of prohibited-item terms in English, Hindi (Devanagari) and Hinglish (Step 19).
 * Matching is on whole words of the normalized text (`findBannedTerms` in @bholtav/validation):
 * plurals (`pistols`), leetspeak, stretched and spaced letters are covered, so list each term once
 * in its plain form.
 *
 * - `block`: clearly prohibited; the listing is rejected automatically (the seller sees only a
 *   category-level reason).
 * - `review`: often harmless (a "replica" toy, "brown sugar" for baking); a moderator decides.
 *
 * Terms only ever get added or deactivated, never renamed: the database row is matched by its
 * normalized text. Moderators can add more in the admin panel (Step 20).
 */
export const BANNED_TERMS: readonly SeedBannedTerm[] = Object.freeze([
  // ── Drugs ───────────────────────────────────────────────────────────────
  ...block(
    'drugs',
    'ganja',
    'charas',
    'afeem',
    'cocaine',
    'heroin',
    'mdma',
    'mephedrone',
    'marijuana',
    'hash oil',
    'codeine syrup',
    'tramadol',
    'गांजा',
    'चरस',
    'अफीम',
    'कोकीन',
    'हेरोइन',
    'स्मैक',
  ),
  // "Opium" is also a perfume, "LSD" a car part (limited-slip differential), "smack" a verb.
  ...review(
    'drugs',
    'weed',
    'brown sugar',
    'ecstasy',
    'opium',
    'lsd',
    'smack',
    'bhang',
    'भांग',
    'alprazolam',
  ),

  // ── Weapons ─────────────────────────────────────────────────────────────
  ...block(
    'weapons',
    'desi katta',
    'desi pistol',
    'country made pistol',
    'country made gun',
    'tamancha',
    'hand grenade',
    'explosives',
    'देसी कट्टा',
    'तमंचा',
    'बंदूक की गोली',
  ),
  // Spray / glue "pistols", toy revolvers, air rifles and rice "कट्टा" (sack) are harmless.
  ...review(
    'weapons',
    'pistol',
    'revolver',
    'katta',
    'rifle',
    'ammunition',
    'live cartridges',
    'कट्टा',
    'पिस्तौल',
  ),

  // ── Adult services ──────────────────────────────────────────────────────
  ...block(
    'adult',
    'escort service',
    'call girl',
    'sex service',
    'body to body massage',
    'porn',
    'कॉल गर्ल',
  ),
  ...review('adult', 'adult videos', 'happy ending massage'),

  // ── Counterfeit goods ───────────────────────────────────────────────────
  ...review(
    'counterfeit',
    'replica',
    'first copy',
    '1st copy',
    'master copy',
    'mirror copy',
    'clone watch',
    'डुप्लीकेट',
  ),

  // ── Protected wildlife ──────────────────────────────────────────────────
  ...block(
    'wildlife',
    'hathi dant',
    'tiger skin',
    'rhino horn',
    'pangolin',
    'star tortoise',
    'red sanders',
    'हाथी दांत',
    'बाघ की खाल',
  ),
  // "Ivory" is also a colour; snake / deer "skin" is often a print.
  ...review(
    'wildlife',
    'ivory',
    'snake skin',
    'deer skin',
    'lal chandan',
    'parrot for sale',
    'तोता',
  ),

  // ── Documents ───────────────────────────────────────────────────────────
  ...block(
    'documents',
    'fake aadhaar',
    'fake aadhar',
    'nakli aadhaar',
    'fake pan card',
    'fake driving licence',
    'fake marksheet',
    'fake degree',
    'fake certificate',
    'fake passport',
    'नकली आधार',
    'नकली पैन कार्ड',
    'नकली मार्कशीट',
  ),

  // ── Financial scams ─────────────────────────────────────────────────────
  ...block(
    'financial_scam',
    'fake currency',
    'counterfeit currency',
    'nakli note',
    'paisa double',
    'double your money',
    'kbc lottery',
    'नकली नोट',
  ),
  ...review(
    'financial_scam',
    'loan without documents',
    'instant loan',
    'guaranteed returns',
    'lottery winner',
  ),

  // ── Hate ────────────────────────────────────────────────────────────────
  ...review('hate', 'nazi memorabilia'),

  // ── Other illegal items ─────────────────────────────────────────────────
  ...block(
    'other',
    'kidney for sale',
    'human organ',
    'blood for sale',
    'pre activated sim',
    'hacked account',
    'signal jammer',
    'mobile jammer',
    'किडनी बिक्री',
  ),
  ...review('other', 'spy camera', 'police uniform', 'prescription drugs'),
]);
