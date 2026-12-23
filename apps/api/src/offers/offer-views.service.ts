import { Injectable, Logger } from '@nestjs/common';
import type { Message as MessageRow, Negotiation } from '@bholtav/db';
import { type ChatOffer, type NegotiationView, offerMessageDataSchema } from '@bholtav/validation';
import { MarketplaceSettingsService } from './marketplace-settings.service.js';
import { OffersRepository } from './offers.repository.js';
import {
  negotiationRole,
  type OfferViewContext,
  toChatOffer,
  toNegotiationView,
} from './offers.view.js';

/**
 * Builds the per-member views of negotiations and of offer cards in chats (Step 15), from the
 * current rows: the offers service answers and broadcasts with them, the chat service fills the
 * live state of offer cards (`ChatMessage.offer`) with them.
 */
@Injectable()
export class OfferViewsService {
  private readonly logger = new Logger(OfferViewsService.name);

  constructor(
    private readonly repository: OffersRepository,
    private readonly settings: MarketplaceSettingsService,
  ) {}

  /** Views of these negotiations for `viewerId` (negotiations they are not a member of are left out). */
  async negotiations(
    viewerId: string,
    rows: readonly Negotiation[],
  ): Promise<Map<string, NegotiationView>> {
    const views = new Map<string, NegotiationView>();
    const own = rows.filter((row) => negotiationRole(row, viewerId) !== undefined);
    if (own.length === 0) return views;
    const ids = own.map((row) => row.id);
    const [settings, offersByNegotiation, reservations, listings] = await Promise.all([
      this.settings.current(),
      this.repository.offersOf(this.repository.primary, ids),
      this.repository.reservationsOf(this.repository.primary, ids),
      this.repository.listingContexts(
        this.repository.primary,
        own.map((row) => row.listingId),
      ),
    ]);
    const now = new Date();
    for (const row of own) {
      const role = negotiationRole(row, viewerId);
      const listing = listings.get(row.listingId);
      if (role === undefined || listing === undefined) continue;
      const context: OfferViewContext = {
        listingStatus: listing.status,
        reservedBuyerId: listing.reservedBuyerId,
        maxProposals: settings.maxBuyerProposals,
        now,
      };
      views.set(
        row.id,
        toNegotiationView(
          row,
          offersByNegotiation.get(row.id) ?? [],
          reservations.get(row.id),
          role,
          context,
        ),
      );
    }
    return views;
  }

  /** The view of one negotiation for `viewerId`, or undefined when not a member. */
  async negotiation(viewerId: string, row: Negotiation): Promise<NegotiationView | undefined> {
    return (await this.negotiations(viewerId, [row])).get(row.id);
  }

  /**
   * The live offer card of each offer message (by message ID) for `viewerId`. Messages whose
   * stored data or offer cannot be found are left out (the chat leaves those messages out).
   */
  async chatOffers(
    viewerId: string,
    messages: readonly MessageRow[],
  ): Promise<Map<string, ChatOffer>> {
    const cards = new Map<string, ChatOffer>();
    const stored = messages.flatMap((message) => {
      if (message.type !== 'offer') return [];
      const data = offerMessageDataSchema.safeParse(message.data);
      if (!data.success) {
        this.logger.warn(`Offer message ${message.id} has invalid data`);
        return [];
      }
      return [{ messageId: message.id, data: data.data }];
    });
    if (stored.length === 0) return cards;
    const [settings, offerRows, negotiationRows] = await Promise.all([
      this.settings.current(),
      this.repository.offersByIds(
        this.repository.primary,
        stored.map((entry) => entry.data.offerId),
      ),
      this.repository.negotiationsByIds(
        this.repository.primary,
        stored.map((entry) => entry.data.negotiationId),
      ),
    ]);
    const negotiationsById = new Map(negotiationRows.map((row) => [row.id, row]));
    const listings = await this.repository.listingContexts(
      this.repository.primary,
      negotiationRows.map((row) => row.listingId),
    );
    const now = new Date();
    for (const { messageId, data } of stored) {
      const offer = offerRows.get(data.offerId);
      const negotiation = negotiationsById.get(data.negotiationId);
      if (offer === undefined || negotiation === undefined) continue;
      if (offer.negotiationId !== negotiation.id) continue;
      const role = negotiationRole(negotiation, viewerId);
      const listing = listings.get(negotiation.listingId);
      if (role === undefined || listing === undefined) continue;
      cards.set(
        messageId,
        toChatOffer(offer, negotiation, role, {
          listingStatus: listing.status,
          reservedBuyerId: listing.reservedBuyerId,
          maxProposals: settings.maxBuyerProposals,
          now,
        }),
      );
    }
    return cards;
  }
}
