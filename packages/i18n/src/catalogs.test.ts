import {
  AuthErrorCode,
  BlockErrorCode,
  CategoryErrorCode,
  CHAT_OFFER_STATUSES,
  CHAT_SYSTEM_CODES,
  ChatErrorCode,
  FavoriteErrorCode,
  itemConditionSchema,
  ListingErrorCode,
  listingStatusSchema,
  MediaErrorCode,
  MODERATION_ACTIONS,
  MODERATION_CASE_KINDS,
  MODERATION_REASON_CODES,
  ModerationErrorCode,
  NEGOTIATION_CLOSED_REASONS,
  NEGOTIATION_STATUSES,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_TYPES,
  NotificationErrorCode,
  OFFER_ACTIONS,
  OfferErrorCode,
  ORDER_ACTIONS,
  ORDER_CANCEL_REASONS,
  ORDER_NOTIFICATION_EVENTS,
  OrderErrorCode,
  orderStatusSchema,
  PAYOUT_ACCOUNT_STATUSES,
  REFUND_STATUSES,
  REPORT_REASONS,
  ReportErrorCode,
  RESPONSE_TIME_BUCKETS,
  ReviewErrorCode,
  SavedSearchErrorCode,
  SearchErrorCode,
  SELL_STEPS,
  SELLER_MODERATION_REASONS,
  SUPPORT_TICKET_REASONS,
  SUPPORT_TICKET_STATUSES,
  SUPPORTED_LANGUAGES,
  TRUST_BADGES,
  TRUST_HINTS,
  trustComponentsSchema,
  UserBlockedCode,
  UserProfileErrorCode,
  ValidationMessage,
} from '@bholtav/validation';
import { describe, expect, it } from 'vitest';
import { sharedCatalogs } from './catalogs.js';
import { en } from './en.js';

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;
const placeholders = (text: string): string[] =>
  [...text.matchAll(PLACEHOLDER)].map((match) => match[1] ?? '').sort();

describe('shared catalogs', () => {
  it('has a catalog for every supported language, with exactly the English keys', () => {
    const englishKeys = Object.keys(en).sort();
    for (const language of SUPPORTED_LANGUAGES) {
      expect(Object.keys(sharedCatalogs[language]).sort()).toEqual(englishKeys);
    }
  });

  it('has no empty text and keeps the same {{placeholders}} in every language', () => {
    for (const language of SUPPORTED_LANGUAGES) {
      for (const [key, text] of Object.entries(sharedCatalogs[language])) {
        expect(text.trim(), `${language} ${key}`).not.toBe('');
        expect(placeholders(text), `${language} ${key}`).toEqual(
          placeholders(en[key as keyof typeof en]),
        );
      }
    }
  });

  it('has text for every validation and auth code the API can return', () => {
    const codes = [
      ...Object.values(ValidationMessage),
      ...Object.values(AuthErrorCode),
      ...Object.values(CategoryErrorCode),
      ...Object.values(MediaErrorCode),
      ...Object.values(ListingErrorCode),
      ...Object.values(SearchErrorCode),
      ...Object.values(FavoriteErrorCode),
      ...Object.values(SavedSearchErrorCode),
      ...Object.values(ChatErrorCode),
      ...Object.values(OfferErrorCode),
      ...Object.values(OrderErrorCode),
      ...Object.values(NotificationErrorCode),
      ...Object.values(ReviewErrorCode),
      ...Object.values(UserProfileErrorCode),
      ...Object.values(ReportErrorCode),
      ...Object.values(BlockErrorCode),
      ...Object.values(ModerationErrorCode),
      UserBlockedCode,
      'profile.not_found',
    ];
    for (const code of codes) expect(Object.hasOwn(en, code), code).toBe(true);
  });

  it('has text for every sell step, listing status, condition and My listings tab', () => {
    const LISTING_STATUSES = listingStatusSchema.options;
    const ITEM_CONDITIONS = itemConditionSchema.options;
    const keys = [
      ...SELL_STEPS.map((step) => `sell.step.${step}`),
      ...LISTING_STATUSES.map((status) => `listing.status.${status}`),
      ...ITEM_CONDITIONS.map((condition) => `listing.condition.${condition}`),
      ...ITEM_CONDITIONS.map((condition) => `sell.details.condition_hint.${condition}`),
      ...[
        'all',
        'draft',
        'pending_review',
        'active',
        'reserved',
        'sold',
        'expired',
        'rejected',
      ].flatMap((tab) => [`myListings.tab.${tab}`, `myListings.empty.${tab}`]),
    ];
    for (const key of keys) expect(Object.hasOwn(en, key), key).toBe(true);
  });

  it('has text for every alert type', () => {
    const ALERT_KEYS: Record<(typeof NOTIFICATION_TYPES)[number], readonly string[]> = {
      'saved_search.new_matches': [
        'alerts.saved_search_new_matches',
        'alerts.saved_search_new_match_one',
      ],
      'favorite.price_drop': ['alerts.price_drop'],
      'offer.received': ['alerts.offer.received', 'push.offer.received.title'],
      'offer.countered': ['alerts.offer.countered_by_seller', 'push.offer.countered.title'],
      'offer.accepted': ['alerts.offer.accepted_buyer', 'push.offer.accepted.title'],
      'offer.declined': ['alerts.offer.declined', 'push.offer.declined.title'],
      'offer.withdrawn': ['alerts.offer.withdrawn', 'push.offer.withdrawn.title'],
      'offer.expired': ['alerts.offer.expired', 'push.offer.expired.title'],
      'offer.listing_available': [
        'alerts.offer.listing_available',
        'push.offer.listing_available.title',
      ],
      'offer.reservation_ended': [
        'alerts.offer.reservation_ended',
        'push.offer.reservation_ended.title',
      ],
      'order.updated': ['alerts.order.updated', 'push.order.updated.title'],
      'review.requested': [
        'alerts.review.requested',
        'alerts.review.requested_generic',
        'push.review.requested.title',
      ],
      'review.received': [
        'alerts.review.received',
        'alerts.review.received_generic',
        'push.review.received.title',
      ],
      'listing.rejected': ['alerts.listing.rejected', 'push.listing.rejected.title'],
      'listing.removed': ['alerts.listing.removed', 'push.listing.removed.title'],
      'payout.activated': ['alerts.payout.activated', 'push.payout.activated.title'],
      'payout.needs_clarification': [
        'alerts.payout.needs_clarification',
        'push.payout.needs_clarification.title',
      ],
    };
    for (const type of NOTIFICATION_TYPES) {
      for (const key of ALERT_KEYS[type]) expect(Object.hasOwn(en, key), key).toBe(true);
    }
    expect(en['alerts.price_drop']).toContain('{{previous}}');
    for (const category of NOTIFICATION_CATEGORIES) {
      for (const part of ['title', 'description']) {
        const key = `settings.notifications.category.${category}.${part}`;
        expect(Object.hasOwn(en, key), key).toBe(true);
      }
    }
  });

  it('really is Hindi (Devanagari) in the Hindi catalog', () => {
    expect(sharedCatalogs.hi['auth.login.title']).toMatch(/[\u0900-\u097F]/);
  });

  it('has text for every chat system message code and offer card status', () => {
    for (const code of CHAT_SYSTEM_CODES) {
      expect(Object.hasOwn(en, `chat.system.${code}`), code).toBe(true);
    }
    for (const status of CHAT_OFFER_STATUSES) {
      expect(Object.hasOwn(en, `chat.offer.status.${status}`), status).toBe(true);
    }
  });

  it('has text for every negotiation status, closed reason and offer action', () => {
    const keys = [
      ...NEGOTIATION_STATUSES.map((status) => `offer.status.${status}`),
      ...NEGOTIATION_CLOSED_REASONS.map((reason) => `offer.closed_reason.${reason}`),
      ...OFFER_ACTIONS.map((action) => `offer.action.${action}`),
      'offer.action.counter_back',
      'offer.action.cancel_reservation',
    ];
    for (const key of keys) expect(Object.hasOwn(en, key), key).toBe(true);
    expect(en['offer.make.minimum_hint']).toContain('{{percent}}');
    expect(en['offer.card.round']).toContain('{{max}}');
  });

  it('never reveals an automatic decline in texts the buyer sees', () => {
    // One text for every decline the buyer is told about.
    expect(en['chat.system.offer.declined']).not.toMatch(/minimum|automatic/i);
    expect(en['offer.closed_reason.declined']).not.toMatch(/minimum|automatic/i);
    expect(en['alerts.offer.declined']).not.toMatch(/minimum|automatic/i);
  });

  it('has text for every order status, action, reason, event and payout status', () => {
    const keys = [
      ...orderStatusSchema.options.map((status) => `order.status.${status}`),
      ...ORDER_ACTIONS.map((action) => `order.action.${action}`),
      ...ORDER_CANCEL_REASONS.map((reason) => `order.cancel_reason.${reason}`),
      ...REFUND_STATUSES.map((status) => `order.refund_status.${status}`),
      ...SUPPORT_TICKET_REASONS.map((reason) => `order.ticket.reason.${reason}`),
      ...SUPPORT_TICKET_STATUSES.map((status) => `order.ticket.status.${status}`),
      ...PAYOUT_ACCOUNT_STATUSES.flatMap((status) => [
        `payout.status.${status}`,
        `payout.status_help.${status}`,
      ]),
      ...ORDER_NOTIFICATION_EVENTS.flatMap((event) => [
        `alerts.order.${event}.buyer`,
        `alerts.order.${event}.seller`,
        `push.order.${event}.title`,
      ]),
    ];
    for (const key of keys) expect(Object.hasOwn(en, key), key).toBe(true);
    expect(en['buy.fee_breakdown']).toBe('Item {{price}} + buyer protection {{fee}} = {{total}}');
  });

  it('has text for every badge, hint, score part, response time and star', () => {
    const keys = [
      ...TRUST_BADGES.flatMap((badge) => [`trust.badge.${badge}`, `trust.badge.${badge}.help`]),
      ...TRUST_HINTS.map((hint) => `trust.hint.${hint}`),
      ...Object.keys(trustComponentsSchema.shape).map((part) => `trust.component.${part}`),
      ...RESPONSE_TIME_BUCKETS.map((bucket) => `trust.response_time.${bucket}`),
      ...[1, 2, 3, 4, 5].map((stars) => `review.form.star.${String(stars)}`),
      'order.action.review',
    ];
    for (const key of keys) expect(Object.hasOwn(en, key), key).toBe(true);
    expect(en['review.blind.explanation']).toContain('{{days}}');
  });

  it('has text for every report reason, moderation reason, case kind, action and limit', () => {
    const keys = [
      ...REPORT_REASONS.map((reason) => `report.reason.${reason}`),
      ...SELLER_MODERATION_REASONS.flatMap((reason) => [reason, `${reason}.fix`]),
      ...MODERATION_REASON_CODES.map((code) => `moderation.reason.${code}`),
      ...MODERATION_CASE_KINDS.map((kind) => `moderation.case.kind.${kind}`),
      ...MODERATION_ACTIONS.map((action) => `moderation.action.${action}`),
      ...[
        ModerationErrorCode.NewAccountListingLimit,
        ModerationErrorCode.NewAccountActiveLimit,
        ModerationErrorCode.NewAccountChatLimit,
        ModerationErrorCode.NewAccountOfferLimit,
      ].map((code) => `${code}.retry`),
    ];
    for (const key of keys) expect(Object.hasOwn(en, key), key).toBe(true);
    expect(en['moderation.new_account_listing_limit.retry']).toContain('{{time}}');
  });
});
