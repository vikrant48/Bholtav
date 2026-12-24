/**
 * Domain enums shared by every app.
 *
 * Each enum is a frozen (`Object.freeze`) `as const` object (use `ListingStatus.Active` in code) plus
 * a union type of its values and a frozen tuple of all values (`LISTING_STATUSES`, handy for Zod and
 * database enums). Freezing makes accidental writes from plain JS (config files) fail too.
 * Values are lowercase snake_case strings: they are stored in PostgreSQL and sent over the API,
 * so never rename a value once it has shipped – add a new one and migrate instead.
 *
 * TypeScript `enum` is deliberately not used: it is not erasable syntax and behaves differently
 * across the toolchains in this repo (tsc, Babel/Metro, Vite).
 */

/** What a signed-in account is allowed to do. Buyers and sellers are both `user`. */
export const UserRole = Object.freeze({
  /** Regular member: can buy, sell, chat, make offers. */
  User: 'user',
  /** Reviews reported content and listings flagged by automatic moderation. */
  Moderator: 'moderator',
  /** Full admin-panel access, including fees and other configuration. */
  Admin: 'admin',
} as const);
export type UserRole = (typeof UserRole)[keyof typeof UserRole];
export const USER_ROLES = Object.freeze([
  'user',
  'moderator',
  'admin',
] as const satisfies readonly UserRole[]);

/**
 * Lifecycle of a listing:
 * draft → pending_review → active ⇄ reserved → sold; active → expired → (renew) active;
 * pending_review → rejected → (edit, publish again) pending_review. A seller's delete archives a
 * published listing; a moderator's takedown removes it.
 */
export const ListingStatus = Object.freeze({
  /** Sell wizard in progress (auto-saved). Visible only to the seller. */
  Draft: 'draft',
  /** Published by the seller, waiting for automatic moderation. */
  PendingReview: 'pending_review',
  /** Live: shown in browse and search. */
  Active: 'active',
  /** An offer or "Buy now" was accepted; held for one buyer for a limited time. */
  Reserved: 'reserved',
  /** Deal completed. */
  Sold: 'sold',
  /** Failed moderation. The seller can edit and resubmit. */
  Rejected: 'rejected',
  /** Taken down by a moderator or admin (e.g. after reports). */
  Removed: 'removed',
  /** Deleted by the seller after publishing. Hidden from everyone, kept for orders and reviews. */
  Archived: 'archived',
  /** Its active time ran out. Hidden from buyers until the seller renews it. */
  Expired: 'expired',
} as const);
export type ListingStatus = (typeof ListingStatus)[keyof typeof ListingStatus];
export const LISTING_STATUSES = Object.freeze([
  'draft',
  'pending_review',
  'active',
  'reserved',
  'sold',
  'rejected',
  'removed',
  'archived',
  'expired',
] as const satisfies readonly ListingStatus[]);

/** Physical condition of a listed item, as declared by the seller. */
export const ItemCondition = Object.freeze({
  /** Unused; may still be sealed or boxed. */
  New: 'new',
  /** Used briefly, no visible wear. */
  LikeNew: 'like_new',
  /** Normal signs of use, fully working. */
  Good: 'good',
  /** Clear wear or cosmetic damage, still working. */
  Fair: 'fair',
  /** Not fully working; sold for repair or parts. */
  NeedsRepair: 'needs_repair',
} as const);
export type ItemCondition = (typeof ItemCondition)[keyof typeof ItemCondition];
export const ITEM_CONDITIONS = Object.freeze([
  'new',
  'like_new',
  'good',
  'fair',
  'needs_repair',
] as const satisfies readonly ItemCondition[]);

/**
 * State of a negotiation between one buyer and the seller of one listing (brief §2 and §8.4).
 * A "backup offer" (sent while the listing is reserved) uses the same states plus a flag.
 */
export const OfferStatus = Object.freeze({
  /** The buyer proposed a price range (first offer or counter); the seller must respond. */
  AwaitingSeller: 'awaiting_seller',
  /** The seller countered with one price; the buyer must respond. */
  AwaitingBuyer: 'awaiting_buyer',
  /** Price agreed. The listing is reserved for this buyer. */
  Accepted: 'accepted',
  /** Declined by the seller, or automatically (the reason is never shown to the buyer). */
  Declined: 'declined',
  /** Withdrawn by the buyer. */
  Withdrawn: 'withdrawn',
  /** Nobody responded in time. */
  Expired: 'expired',
} as const);
export type OfferStatus = (typeof OfferStatus)[keyof typeof OfferStatus];
export const OFFER_STATUSES = Object.freeze([
  'awaiting_seller',
  'awaiting_buyer',
  'accepted',
  'declined',
  'withdrawn',
  'expired',
] as const satisfies readonly OfferStatus[]);

/** How buyer and seller complete a deal (brief §2 "After agreement"). */
export const DealMethod = Object.freeze({
  /** Option A: meet in person, both mark the deal completed. Free. */
  MeetInPerson: 'meet_in_person',
  /** Option B: escrow through Razorpay Route. Buyer pays a protection fee. */
  SecurePay: 'secure_pay',
} as const);
export type DealMethod = (typeof DealMethod)[keyof typeof DealMethod];
export const DEAL_METHODS = Object.freeze([
  'meet_in_person',
  'secure_pay',
] as const satisfies readonly DealMethod[]);

/**
 * Lifecycle of an order (created when an offer is accepted or "Buy now" is used).
 *
 * Meet in person: awaiting_meetup → completed | cancelled
 * Secure Pay:     awaiting_payment → paid | cancelled
 *                 paid → completed | disputed | refunded (no hand-over in time)
 *                 disputed → completed | refunded
 * Enforced by the database trigger `orders_check_transition` (Step 17).
 */
export const OrderStatus = Object.freeze({
  /** Meet in person: waiting for both users to mark the deal completed. */
  AwaitingMeetup: 'awaiting_meetup',
  /** Secure Pay: waiting for the buyer to pay. */
  AwaitingPayment: 'awaiting_payment',
  /** Secure Pay: payment captured and held in escrow until the buyer confirms receipt. */
  Paid: 'paid',
  /** Buyer raised a dispute; escrowed money is frozen until it is resolved. */
  Disputed: 'disputed',
  /** Deal done. For Secure Pay the money is released to the seller. */
  Completed: 'completed',
  /** Secure Pay: money returned to the buyer (in full, including the buyer protection fee). */
  Refunded: 'refunded',
  /** Called off before completion (e.g. the reservation expired before payment). */
  Cancelled: 'cancelled',
} as const);
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];
export const ORDER_STATUSES = Object.freeze([
  'awaiting_meetup',
  'awaiting_payment',
  'paid',
  'disputed',
  'completed',
  'refunded',
  'cancelled',
] as const satisfies readonly OrderStatus[]);

/**
 * State of an account. Deleting an account (DPDP Act) anonymises it instead of removing the row,
 * so references from listings, orders and reviews stay valid.
 */
export const AccountStatus = Object.freeze({
  /** Normal account. */
  Active: 'active',
  /**
   * Blocked for a while by a moderator or admin (until a date, or until lifted): cannot sign in,
   * listings hidden from search.
   */
  Suspended: 'suspended',
  /** Deleted at the user's request: personal data removed, sign-in impossible. */
  Deleted: 'deleted',
  /**
   * Banned for good by an admin (Step 20): cannot sign in, sessions revoked, live listings
   * removed. Only an admin can unban.
   */
  Banned: 'banned',
} as const);
export type AccountStatus = (typeof AccountStatus)[keyof typeof AccountStatus];
export const ACCOUNT_STATUSES = Object.freeze([
  'active',
  'suspended',
  'deleted',
  'banned',
] as const satisfies readonly AccountStatus[]);

/** Where a signed-in session (device) runs. Each device has its own refresh tokens. */
export const DevicePlatform = Object.freeze({
  Android: 'android',
  Ios: 'ios',
  Web: 'web',
  /**
   * The admin panel (Step 20): a separate, short staff session with two-factor sign-in. Never
   * accepted by the app sign-in endpoints (they use `APP_DEVICE_PLATFORMS`).
   */
  Admin: 'admin',
} as const);
export type DevicePlatform = (typeof DevicePlatform)[keyof typeof DevicePlatform];
export const DEVICE_PLATFORMS = Object.freeze([
  'android',
  'ios',
  'web',
  'admin',
] as const satisfies readonly DevicePlatform[]);
/** Platforms the app sign-in endpoints accept (every platform except the admin panel). */
export type AppDevicePlatform = Exclude<DevicePlatform, 'admin'>;
export const APP_DEVICE_PLATFORMS = Object.freeze([
  'android',
  'ios',
  'web',
] as const satisfies readonly AppDevicePlatform[]);

/** What an uploaded file is for. It decides the allowed types, size limit and processing. */
export const MediaPurpose = Object.freeze({
  /** A listing photo (3–10 per listing): processed into WebP thumb/medium/large. */
  ListingPhoto: 'listing_photo',
  /** The mandatory 5–10 second listing video: uploaded to and streamed by Mux. */
  ListingVideo: 'listing_video',
  /** A profile photo: processed into square WebP sizes. */
  Avatar: 'avatar',
  /**
   * A photo sent in a chat (Step 14): processed like a listing photo, but its WebP sizes stay
   * private (never on the public CDN); only the two chat members get short-lived signed links.
   */
  ChatImage: 'chat_image',
} as const);
export type MediaPurpose = (typeof MediaPurpose)[keyof typeof MediaPurpose];
export const MEDIA_PURPOSES = Object.freeze([
  'listing_photo',
  'listing_video',
  'avatar',
  'chat_image',
] as const satisfies readonly MediaPurpose[]);

/** Lifecycle of an uploaded file. */
export const MediaStatus = Object.freeze({
  /** Upload URL issued; waiting for the file. */
  PendingUpload: 'pending_upload',
  /** File received; being checked and processed (images: worker, video: Mux). */
  Processing: 'processing',
  /** Processed and safe to show (EXIF/GPS removed, real type verified). */
  Ready: 'ready',
  /** Rejected or failed (see the failure reason); never shown. */
  Failed: 'failed',
  /** Removed by its owner; its files are being deleted. */
  Deleted: 'deleted',
} as const);
export type MediaStatus = (typeof MediaStatus)[keyof typeof MediaStatus];
export const MEDIA_STATUSES = Object.freeze([
  'pending_upload',
  'processing',
  'ready',
  'failed',
  'deleted',
] as const satisfies readonly MediaStatus[]);

/** Kind of a chat message (Step 14). */
export const MessageType = Object.freeze({
  /** Plain text written by a chat member. */
  Text: 'text',
  /** A photo sent by a chat member (private: shown to the two members only, via signed links). */
  Image: 'image',
  /** A live offer card of the bargaining flow (created by the offers service from Step 15). */
  Offer: 'offer',
  /** A notice written by the system (e.g. "This item has been sold"); it has no sender. */
  System: 'system',
} as const);
export type MessageType = (typeof MessageType)[keyof typeof MessageType];
export const MESSAGE_TYPES = Object.freeze([
  'text',
  'image',
  'offer',
  'system',
] as const satisfies readonly MessageType[]);
